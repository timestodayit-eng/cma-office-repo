package expo.modules.wifiattendance

// Auto attendance by office WiFi.
//
// A FOREGROUND service: Android shows its notification the whole time it runs ("CMA Office:
// auto attendance is on"), so the person always knows. It is the "location" kind because Android
// shows the WiFi router's MAC ID (BSSID) only to apps with the location permission; it does NOT
// use GPS and sends no location.
//
//  - Phone joins an office router         -> "in"  (the server checks the person in, or back in)
//  - Phone leaves the office WiFi          -> waits graceMin minutes; still away -> "out" with the
//                                              time the WiFi was lost (short drops do nothing)
//  - No internet at that moment            -> the event waits and is sent later, with its own time
//
// The server decides everything else (rules on/off, office routers, late, already checked out).

import android.app.AlarmManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.SharedPreferences
import android.content.pm.ServiceInfo
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.NetworkRequest
import android.net.wifi.WifiInfo
import android.net.wifi.WifiManager
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.SystemClock
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import org.json.JSONArray
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone
import java.util.concurrent.Executors

class WifiAttendanceService : Service() {
  companion object {
    private const val PREFS = "cma_wifi_attendance"
    private const val CHANNEL = "cma_auto_attendance"
    private const val NOTE_ID = 7311
    private const val TICK = "expo.modules.wifiattendance.TICK"
    private const val TICK_MS = 5 * 60_000L

    fun prefs(ctx: Context): SharedPreferences = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    /** aa-bb-cc-dd-ee-ff -> aa:bb:cc:dd:ee:ff; null when Android hid it (02:00:00:00:00:00) or it is not a MAC. */
    fun norm(v: String?): String? {
      val h = (v ?: "").lowercase(Locale.ROOT).filter { it in '0'..'9' || it in 'a'..'f' }
      if (h.length != 12 || h == "000000000000" || h == "020000000000") return null
      return h.chunked(2).joinToString(":")
    }

    /** Same router: its 2.4 / 5 GHz and extra networks differ only in the last part of the MAC
     *  (some also set the "local" bit of the first part). Same rule as the server (lib/attendance.ts). */
    fun routerKey(b: String): String {
      val p = b.split(":").toMutableList()
      if (p.size != 6) return b
      p[0] = String.format(Locale.ROOT, "%02x", p[0].toInt(16) and 0x02.inv())
      return p.subList(0, 5).joinToString(":")
    }
  }

  private val main = Handler(Looper.getMainLooper())
  private val io = Executors.newSingleThreadExecutor()
  private var wifiCb: ConnectivityManager.NetworkCallback? = null
  private var netCb: ConnectivityManager.NetworkCallback? = null
  /** null = not on WiFi, "" = on WiFi but Android hides the router (Location off), else the router's MAC. */
  private var current: String? = null
  private var wifiNet: Network? = null
  private val tick = object : Runnable {
    override fun run() { evaluate(); main.postDelayed(this, TICK_MS) }
  }

  private val p get() = prefs(this)

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onCreate() {
    super.onCreate()
    channel()
    try {
      val type = if (Build.VERSION.SDK_INT >= 29) ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION else 0
      ServiceCompat.startForeground(this, NOTE_ID, note(p.getString("line", null) ?: "Waiting for the office WiFi"), type)
    } catch (t: Throwable) {
      // Android did not allow it (for example restarted in the background without the Location permission).
      p.edit().putString("line", "Stopped. Open the CMA Office app to turn it on again.").apply()
      stopSelf()
    }
  }

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    if (!p.getBoolean("enabled", false)) { stopSelf(); return START_NOT_STICKY }
    if (wifiCb == null) listen()
    main.removeCallbacks(tick)
    main.post(tick)
    return START_STICKY
  }

  override fun onDestroy() {
    main.removeCallbacks(tick)
    val cm = getSystemService(ConnectivityManager::class.java)
    wifiCb?.let { runCatching { cm.unregisterNetworkCallback(it) } }
    netCb?.let { runCatching { cm.unregisterNetworkCallback(it) } }
    wifiCb = null; netCb = null
    io.shutdown()
    super.onDestroy()
  }

  // ---------- WiFi ----------

  private fun listen() {
    val cm = getSystemService(ConnectivityManager::class.java)
    val req = NetworkRequest.Builder().addTransportType(NetworkCapabilities.TRANSPORT_WIFI).build()
    val cb = if (Build.VERSION.SDK_INT >= 31) {
      object : ConnectivityManager.NetworkCallback(FLAG_INCLUDE_LOCATION_INFO) {
        override fun onCapabilitiesChanged(network: Network, caps: NetworkCapabilities) { onWifi(network, caps) }
        override fun onLost(network: Network) { onWifiLost(network) }
      }
    } else {
      object : ConnectivityManager.NetworkCallback() {
        override fun onCapabilitiesChanged(network: Network, caps: NetworkCapabilities) { onWifi(network, caps) }
        override fun onLost(network: Network) { onWifiLost(network) }
      }
    }
    cm.registerNetworkCallback(req, cb)
    wifiCb = cb
    // Any internet (WiFi or mobile data) came back: send what is waiting.
    val any = object : ConnectivityManager.NetworkCallback() {
      override fun onAvailable(network: Network) { main.postDelayed({ flush() }, 3000) }
    }
    runCatching { cm.registerDefaultNetworkCallback(any) }.onSuccess { netCb = any }
  }

  private fun onWifi(network: Network, caps: NetworkCapabilities) {
    var b: String? = null
    if (Build.VERSION.SDK_INT >= 31) b = norm((caps.transportInfo as? WifiInfo)?.bssid)
    if (b == null) b = legacyBssid()
    main.post {
      val changed = current != (b ?: "")
      wifiNet = network
      current = b ?: ""
      if (changed) evaluate()
    }
  }

  private fun onWifiLost(network: Network) {
    main.post {
      if (wifiNet != null && wifiNet != network) return@post
      wifiNet = null
      current = null
      evaluate()
    }
  }

  @Suppress("DEPRECATION")
  private fun legacyBssid(): String? = runCatching {
    (applicationContext.getSystemService(Context.WIFI_SERVICE) as WifiManager).connectionInfo?.bssid
  }.getOrNull()?.let { norm(it) }

  // ---------- the decision ----------

  private fun office(): Set<String> = (p.getString("office", "") ?: "").split(",").filter { it.isNotBlank() }.map { routerKey(it) }.toSet()
  private fun graceMs() = p.getInt("graceMin", 15) * 60_000L

  /** Looks at where the phone is now and queues "in" / "out" when it changed. Runs on the main thread. */
  private fun evaluate() {
    if (!p.getBoolean("enabled", false)) { stopSelf(); return }
    if (Build.VERSION.SDK_INT < 31 && current != null) current = legacyBssid() ?: ""
    val now = System.currentTimeMillis()
    val el = SystemClock.elapsedRealtime()
    val e = p.edit()
    var atOffice = p.getBoolean("atOffice", false)
    val leftAt = p.getLong("leftAt", 0L)
    val leftEl = p.getLong("leftEl", 0L)
    // Away for longer than the grace time (or the phone restarted meanwhile): that was a real check out.
    val awayLong = leftAt > 0 && (el < leftEl || el - leftEl >= graceMs() || now - leftAt >= graceMs())
    val cur = current

    if (cur == "") {
      // On a WiFi, but Android hides which one: Location is off or not allowed. Nothing changes.
      if (awayLong && atOffice) { queue("out", leftAt, null); atOffice = false; e.putLong("leftAt", 0L) }
      e.putBoolean("atOffice", atOffice).apply()
      show("Turn on Location so the app can see the office WiFi")
      flush(); return
    }

    val inOffice = cur != null && routerKey(cur) in office()
    if (inOffice) {
      if (leftAt > 0) {
        if (awayLong && atOffice) { queue("out", leftAt, null); atOffice = false }
        else show("Back on office WiFi · still checked in")
        e.putLong("leftAt", 0L)
      }
      val today = day(now)
      if (!atOffice || p.getString("inDay", "") != today) {
        queue("in", now, cur)
        atOffice = true
        e.putString("inDay", today)
        show("On office WiFi · checking in…")
      }
    } else if (atOffice) {
      if (leftAt == 0L) {
        e.putLong("leftAt", now).putLong("leftEl", el)
        wakeAfter(graceMs() + 15_000L)
        show("Left the office WiFi at ${clock(now)} · checks out if not back in ${p.getInt("graceMin", 15)} min")
      } else if (awayLong) {
        queue("out", leftAt, null)
        atOffice = false
        e.putLong("leftAt", 0L)
      }
    } else if (p.getString("pending", "[]") == "[]" && (p.getString("line", "") ?: "").isEmpty()) {
      show("Waiting for the office WiFi")
    }
    e.putBoolean("atOffice", atOffice).apply()
    flush()
  }

  /** Wake the service at the end of the grace time even if the phone is asleep. */
  private fun wakeAfter(ms: Long) {
    runCatching {
      val am = getSystemService(AlarmManager::class.java)
      val pi = PendingIntent.getService(this, 1, Intent(this, WifiAttendanceService::class.java).setAction(TICK),
        PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
      am.setAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, SystemClock.elapsedRealtime() + ms, pi)
    }
  }

  // ---------- sending ----------

  @Synchronized private fun queue(event: String, at: Long, bssid: String?) {
    val arr = runCatching { JSONArray(p.getString("pending", "[]")) }.getOrDefault(JSONArray())
    arr.put(JSONObject().put("event", event).put("at", at).put("bssid", bssid ?: JSONObject.NULL))
    p.edit().putString("pending", arr.toString()).apply()
  }

  @Volatile private var sending = false

  /** Sends the waiting events in order, one at a time, on a background thread. */
  private fun flush() {
    if (sending || p.getString("pending", "[]") == "[]") return
    sending = true
    io.execute {
      try {
        while (true) {
          val arr = runCatching { JSONArray(p.getString("pending", "[]")) }.getOrDefault(JSONArray())
          if (arr.length() == 0) break
          val ev = arr.getJSONObject(0)
          // Older than 3 days: drop it, HR can fix that day by hand.
          if (System.currentTimeMillis() - ev.optLong("at") > 3 * 86_400_000L) { drop(); continue }
          val r = post(ev) ?: break // no internet: try again later
          if (r.optInt("_code") == 401) {
            main.post { show("Open the CMA Office app once, so auto attendance can log in again") }
            break
          }
          drop()
          val msg = r.optString("msg")
          if (msg.isNotEmpty()) main.post { show(msg) }
          if (r.optBoolean("stop")) {
            main.post {
              p.edit().putBoolean("enabled", false).putString("line", "").apply()
              stopSelf()
            }
            break
          }
        }
      } finally {
        sending = false
      }
    }
  }

  @Synchronized private fun drop() {
    val arr = runCatching { JSONArray(p.getString("pending", "[]")) }.getOrDefault(JSONArray())
    val rest = JSONArray()
    for (i in 1 until arr.length()) rest.put(arr.get(i))
    p.edit().putString("pending", rest.toString()).apply()
  }

  /** null = could not reach the server. */
  private fun post(ev: JSONObject): JSONObject? {
    val url = p.getString("url", "") ?: ""
    val token = p.getString("token", "") ?: ""
    if (url.isEmpty()) return JSONObject().put("stop", true)
    return try {
      val c = URL("$url/api/attendance/auto").openConnection() as HttpURLConnection
      c.requestMethod = "POST"
      c.connectTimeout = 15_000
      c.readTimeout = 20_000
      c.doOutput = true
      c.setRequestProperty("content-type", "application/json")
      c.setRequestProperty("authorization", "Bearer $token")
      c.outputStream.use { it.write(ev.toString().toByteArray()) }
      val code = c.responseCode
      val body = (if (code in 200..299) c.inputStream else c.errorStream)?.bufferedReader()?.use { it.readText() } ?: ""
      c.disconnect()
      if (code >= 500) return null
      (runCatching { JSONObject(body) }.getOrDefault(JSONObject())).put("_code", code)
    } catch (t: Throwable) {
      null
    }
  }

  // ---------- notification ----------

  private fun channel() {
    if (Build.VERSION.SDK_INT < 26) return
    val nm = getSystemService(NotificationManager::class.java)
    if (nm.getNotificationChannel(CHANNEL) == null) {
      nm.createNotificationChannel(NotificationChannel(CHANNEL, "Auto attendance", NotificationManager.IMPORTANCE_LOW).apply {
        description = "Shows while CMA Office checks you in and out by the office WiFi"
        setShowBadge(false)
      })
    }
  }

  private fun note(line: String): Notification {
    val open = packageManager.getLaunchIntentForPackage(packageName)
    val pi = open?.let { PendingIntent.getActivity(this, 0, it, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT) }
    return NotificationCompat.Builder(this, CHANNEL)
      .setSmallIcon(applicationInfo.icon)
      .setContentTitle("CMA Office: auto attendance is on")
      .setContentText(line)
      .setStyle(NotificationCompat.BigTextStyle().bigText("$line\nChecks you in on the office WiFi and out when you leave it. Turn it off in the app: Attendance → My day."))
      .setOngoing(true)
      .setOnlyAlertOnce(true)
      .setColor(0xFF4A74B0.toInt())
      .setContentIntent(pi)
      .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
      .build()
  }

  private fun show(line: String) {
    p.edit().putString("line", line).apply()
    runCatching { getSystemService(NotificationManager::class.java).notify(NOTE_ID, note(line)) }
  }

  private fun dhaka(fmt: String) = SimpleDateFormat(fmt, Locale.US).apply { timeZone = TimeZone.getTimeZone("Asia/Dhaka") }
  private fun day(ms: Long) = dhaka("yyyy-MM-dd").format(Date(ms))
  private fun clock(ms: Long) = dhaka("h:mm a").format(Date(ms))
}
