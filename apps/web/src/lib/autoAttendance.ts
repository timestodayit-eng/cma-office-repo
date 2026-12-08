// Auto attendance by office WiFi (Android app).
//
// The phone runs a small foreground service (always with a notification) that watches the WiFi:
//  - joins an office router            -> POST /api/attendance/auto { event: "in",  at, bssid }
//  - off the office WiFi for graceMin  -> POST /api/attendance/auto { event: "out", at }   (at = when the WiFi was lost)
// Short drops shorter than graceMin send nothing. Events wait on the phone while there is no internet,
// and keep their own time. The server checks everything again here.
//
// The person agrees on a full-screen notice in the app first and can turn it off in Attendance → My day.
// Admins turn the feature on in Attendance → Rules and see who has it on.
import { SignJWT, jwtVerify } from "jose";
import { canAccess, type Access, type Level } from "@cma/core";
import { prisma } from "./db";
import { getAttRules, isLate, isOfficeWifi, normBssid, noteWifiMiss, timeFor, clock, type AttRules } from "./attendance";
import { setSharing } from "./location";

export type AutoRules = { on: boolean; graceMin: number; who: "all" | "some"; people: string[] };
export const DEFAULT_AUTO: AutoRules = { on: false, graceMin: 15, who: "all", people: [] };
export const autoRules = (r: AttRules): AutoRules => ({ ...DEFAULT_AUTO, ...(r.auto ?? {}) });
export const autoForUser = (a: AutoRules, userId: string) => a.on && (a.who === "all" || a.people.includes(userId));

/** Dhaka calendar day of a moment, as the Attendance.date value (midnight UTC of that day). */
export function dhakaDay(d: Date) {
  return new Date(new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Dhaka" }).format(d) + "T00:00:00Z");
}

// ---------- phone token ----------
function secret() {
  const s = process.env.SESSION_SECRET;
  if (!s || s.length < 32) throw new Error("SESSION_SECRET must be set (32+ characters)");
  return new TextEncoder().encode(s);
}
/** Only opens /api/attendance/auto. Renewed every time the app is opened. */
export async function autoToken(userId: string) {
  return new SignJWT({ sub: userId, typ: "auto" }).setProtectedHeader({ alg: "HS256" }).setIssuedAt().setExpirationTime("30d").sign(secret());
}
async function autoUser(req: Request) {
  const h = req.headers.get("authorization") ?? "";
  const tok = h.startsWith("Bearer ") ? h.slice(7) : "";
  if (!tok) return null;
  try {
    const { payload } = await jwtVerify(tok, secret());
    if (payload.typ !== "auto" || !payload.sub) return null;
    const u = await prisma.user.findUnique({ where: { id: payload.sub }, include: { permissions: true } });
    if (!u?.active) return null;
    const perms = Object.fromEntries(u.permissions.map((p) => [p.module, p.access])) as Record<string, Access>;
    return { id: u.id, ok: !u.external && canAccess(u.level as Level, perms, "attendance", "VIEW") };
  } catch {
    return null;
  }
}

// ---------- who has it on (shown to admins) ----------
export type AutoState = { on: boolean; at: string; note?: string; last?: string };
const KEY = "autoatt:status";
export async function autoStates(): Promise<Record<string, AutoState>> {
  const s = await prisma.setting.findUnique({ where: { key: KEY } });
  return (s?.value as Record<string, AutoState> | undefined) ?? {};
}
export async function setAutoState(userId: string, patch: Partial<AutoState>) {
  const all = await autoStates();
  const prev = all[userId];
  if (prev && Object.entries(patch).every(([k, v]) => prev[k as keyof AutoState] === v) && Date.now() - Date.parse(prev.at) < 6 * 3600_000) return;
  all[userId] = Object.assign({ on: false }, prev, patch, { at: new Date().toISOString() });
  await prisma.setting.upsert({ where: { key: KEY }, update: { value: all as never }, create: { key: KEY, value: all as never } });
}

export type AutoOrder = { on: true; token: string; office: string[]; graceMin: number } | { on: false; why: string };

/** What the page tells the phone app on every start: run auto attendance (with a fresh token) or stop it. */
export async function autoOrder(userId: string, rules?: AttRules): Promise<AutoOrder> {
  const r = rules ?? (await getAttRules());
  const a = autoRules(r);
  if (!autoForUser(a, userId)) return { on: false, why: "Auto attendance is off for this person" };
  if (!r.wifi.length) return { on: false, why: "The office WiFi is not set yet" };
  return { on: true, token: await autoToken(userId), office: r.wifi.map((w) => w.bssid), graceMin: a.graceMin };
}

// ---------- the events ----------
type Answer = { ok?: boolean; msg?: string; stop?: boolean };

export async function handleAuto(req: Request): Promise<{ status: number; body: Answer }> {
  const u = await autoUser(req);
  if (!u) return { status: 401, body: { msg: "Open the CMA Office app once, so auto attendance can log in again" } };
  const r = await getAttRules();
  const a = autoRules(r);
  if (!u.ok || !autoForUser(a, u.id)) {
    await setAutoState(u.id, { on: false, note: "Turned off by the office" });
    return { status: 200, body: { stop: true, msg: "Auto attendance is off for you" } };
  }
  const b = (await req.json().catch(() => ({}))) as { event?: unknown; at?: unknown; bssid?: unknown; ssid?: unknown };
  const now = Date.now();
  const raw = typeof b.at === "number" ? b.at : now;
  // The phone's own time of the event, but never in the future and at most 3 days old.
  const at = new Date(Math.min(now, Math.max(raw, now - 3 * 86400_000)));
  const date = dhakaDay(at);
  const where = { userId_date: { userId: u.id, date } };
  const ex = await prisma.attendance.findUnique({ where });

  if (b.event === "in") {
    const bssid = normBssid(b.bssid);
    if (!bssid || !isOfficeWifi(r, bssid)) {
      if (bssid) await noteWifiMiss(u.id, bssid, b.ssid).catch(() => {});
      return { status: 200, body: { msg: "This WiFi is not saved as office WiFi" } };
    }
    await setAutoState(u.id, { on: true, note: undefined });
    if (ex && ex.status !== "PRESENT") return { status: 200, body: { msg: ex.status === "LEAVE" ? "Today is a leave day, so you are not checked in" : "HR marked today, so the app did not check you in" } };
    if (ex?.method === "admin") return { status: 200, body: { msg: "HR set today's attendance by hand" } };
    if (!ex?.checkIn) {
      const data = { checkIn: at, late: isLate(at, timeFor(r, u.id)), method: "auto", status: "PRESENT", bssid };
      const row = await prisma.attendance.upsert({ where, update: data, create: { userId: u.id, date, ...data } });
      return { status: 200, body: { ok: true, msg: `Checked in at ${clock(row.checkIn)} on office WiFi${row.late ? " (late)" : ""}` } };
    }
    if (ex.checkOut) {
      // Came back to the office after being checked out: the day goes on, the last time you leave counts.
      await prisma.attendance.update({ where: { id: ex.id }, data: { checkOut: null, outLat: null, outLng: null, outAcc: null } });
      return { status: 200, body: { ok: true, msg: `Back at the office · checked in since ${clock(ex.checkIn)}` } };
    }
    return { status: 200, body: { ok: true, msg: `Checked in since ${clock(ex.checkIn)} · on office WiFi` } };
  }

  if (b.event === "out") {
    await setAutoState(u.id, { on: true, note: undefined });
    if (!ex?.checkIn || ex.status !== "PRESENT" || ex.checkOut) return { status: 200, body: { msg: `Left the office WiFi at ${clock(at)}` } };
    if (ex.method === "admin") return { status: 200, body: { msg: "HR set today's attendance by hand" } };
    // Field staff go out for work: they check out with the button.
    if ((r.field ?? []).includes(u.id)) return { status: 200, body: { msg: `Left the office WiFi at ${clock(at)} · field staff check out with the button` } };
    const out = at < ex.checkIn ? ex.checkIn : at;
    await prisma.attendance.update({ where: { id: ex.id }, data: { checkOut: out } });
    await setSharing(u.id, "stopped", "Checked out (left the office WiFi)").catch(() => {});
    return { status: 200, body: { ok: true, msg: `Checked out at ${clock(out)} (left the office WiFi)` } };
  }
  return { status: 400, body: { msg: "Unknown event" } };
}
