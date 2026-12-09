import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { Icon, type NavItem } from "@/components/Nav";
import { moduleColor } from "@/lib/colors";

const MODS: [Parameters<Awaited<ReturnType<typeof requireUser>>["can"]>[0] | null, string, NavItem["icon"], string, string][] = [
  [null, "/notices", "bell", "Notices", moduleColor("/notices")],
  ["tasks", "/tasks", "tasks", "Tasks", moduleColor("/tasks")],
  ["ai", "/command", "command", "Command Center", moduleColor("/command")],
  ["logsheet", "/logsheet", "sheet", "Log Sheet", moduleColor("/logsheet")],
  ["marketing", "/marketing", "marketing", "Marketing", moduleColor("/marketing")],
  ["broadcast", "/broadcast", "broadcast", "Broadcast", moduleColor("/broadcast")],
  ["recruitment", "/recruitment", "recruit", "Recruitment", moduleColor("/recruitment")],
  ["users", "/users", "users", "Users & Permissions", moduleColor("/users")],
  ["requests", "/requests", "requests", "Requests", moduleColor("/requests")],
  ["settings", "/settings", "settings", "Settings", moduleColor("/settings")],
  ["attendance", "/attendance", "attendance", "Attendance", moduleColor("/attendance")],
  ["payroll", "/payroll", "payroll", "Payroll", moduleColor("/payroll")],
  ["performance", "/performance", "performance", "Performance", moduleColor("/performance")],
  ["monitor", "/monitor", "monitor", "Work Monitor", moduleColor("/monitor")],
  [null, "/mytime", "clock", "My time", moduleColor("/mytime")],
  [null, "/notifications", "bell", "Notifications", moduleColor("/notifications")],
];

export default async function Modules() {
  const u = await requireUser();
  return (
    <>
      <h1 className="h1">Modules</h1>
      <div className="mods">
        {MODS.filter(([m]) => !m || (m === "monitor" ? u.has("monitor") : u.can(m))).map(([, href, ic, label, color]) => (
          <Link key={href} href={href} className="mod" style={{ "--c": color } as React.CSSProperties}>
            <span className="ic"><Icon name={ic} /></span><b>{label}</b>
          </Link>
        ))}
      </div>
    </>
  );
}
