package expo.modules.wifiattendance

import android.content.Context
import android.content.Intent
import androidx.core.content.ContextCompat
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import org.json.JSONObject

/** JS side: modules/wifi-attendance/index.ts. The page inside the app sends the config (server, token, office routers). */
class WifiAttendanceModule : Module() {
  private val ctx: Context
    get() = appContext.reactContext?.applicationContext ?: throw CodedException("The app is not ready yet")

  override fun definition() = ModuleDefinition {
    Name("WifiAttendance")

    AsyncFunction("start") { json: String ->
      val o = JSONObject(json)
      val office = o.optJSONArray("office")
      val list = mutableListOf<String>()
      if (office != null) for (i in 0 until office.length()) WifiAttendanceService.norm(office.optString(i))?.let { list.add(it) }
      val url = o.optString("url").trimEnd('/')
      val token = o.optString("token")
      if (url.isEmpty() || token.isEmpty()) throw CodedException("The page did not send what the app needs")
      val p = WifiAttendanceService.prefs(ctx)
      val old = p.getString("office", "") ?: ""
      val e = p.edit()
        .putBoolean("enabled", true)
        .putString("url", url)
        .putString("token", token)
        .putString("office", list.joinToString(","))
        .putInt("graceMin", o.optInt("graceMin", 15).coerceIn(0, 240))
      // Other routers now: start from "not at the office" so the next check is fresh.
      if (old != list.joinToString(",")) e.putBoolean("atOffice", false).putLong("leftAt", 0L)
      e.apply()
      try {
        ContextCompat.startForegroundService(ctx, Intent(ctx, WifiAttendanceService::class.java))
      } catch (t: Throwable) {
        throw CodedException("Android did not let the app start auto attendance: " + (t.message ?: t.javaClass.simpleName))
      }
      true
    }

    Function("stop") {
      WifiAttendanceService.prefs(ctx).edit()
        .putBoolean("enabled", false).putBoolean("atOffice", false).putLong("leftAt", 0L).putString("line", "")
        .apply()
      ctx.stopService(Intent(ctx, WifiAttendanceService::class.java))
      Unit
    }

    Function("isOn") { WifiAttendanceService.prefs(ctx).getBoolean("enabled", false) }

    Function("status") { WifiAttendanceService.prefs(ctx).getString("line", "") ?: "" }
  }
}
