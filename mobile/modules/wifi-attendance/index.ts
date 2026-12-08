// Auto attendance by office WiFi (Android only). The native part is a foreground service with a
// notification that is always visible while it runs: see android/.../WifiAttendanceService.kt.
import { requireOptionalNativeModule } from "expo";

type Native = {
  start(config: string): Promise<boolean>;
  stop(): void;
  isOn(): boolean;
  status(): string;
};

const N = requireOptionalNativeModule<Native>("WifiAttendance");

export type AutoConfig = { url: string; token: string; office: string[]; graceMin: number };

export const autoAvailable = () => !!N;
export async function startAuto(c: AutoConfig) {
  if (!N) throw new Error("This phone's app does not have auto attendance. Install the new CMA Office app.");
  return N.start(JSON.stringify(c));
}
export function stopAuto() { N?.stop(); }
export function autoIsOn() { return N?.isOn() ?? false; }
/** What the notification says now, for example "Checked in 9:02 AM on office WiFi". */
export function autoStatus() { return N?.status() ?? ""; }
