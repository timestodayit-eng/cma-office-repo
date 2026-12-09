import { COMPANY_COLOR, REQUEST_TYPE, STATUS, PRIORITY, MODULE_COLOR } from "@/lib/colors";

type CSS = React.CSSProperties;

/** Coloured tag for a request type (Review, QC, Modify, Approval, Raw file, Custom). */
export function ReqTag({ type }: { type: string }) {
  const t = REQUEST_TYPE[type] ?? { label: type, color: "#64748b", icon: "•" };
  return <span className="tag" style={{ "--c": t.color } as CSS}>{t.icon} {t.label}</span>;
}

/** Coloured tag for a company. */
export function CoTag({ short, name }: { short: string; name: string }) {
  return <span className="tag co" style={{ "--c": COMPANY_COLOR[short] ?? "#64748b" } as CSS}>{name}</span>;
}

/** What each colour means: one small card, so nobody has to guess. */
export function ColourGuide({ open = false }: { open?: boolean }) {
  const group = (title: string, items: [string, string][]) => (
    <div className="cg-g">
      <span className="cg-t">{title}</span>
      <div className="cg-i">{items.map(([l, c]) => <span key={l} className="tag" style={{ "--c": c } as CSS}>{l}</span>)}</div>
    </div>
  );
  return (
    <details className="card cg" open={open}>
      <summary><b>Colour guide</b><span className="small muted">What each colour means</span></summary>
      {group("Status", Object.values(STATUS).filter((s) => s.label !== "Waiting").map((s) => [s.label, s.color]))}
      {group("Companies", [["Creative International", COMPANY_COLOR.CI], ["Coastal Manpower", COMPANY_COLOR.CM], ["SM Enterprise", COMPANY_COLOR.SM]])}
      {group("Requests", Object.values(REQUEST_TYPE).map((r) => [r.label, r.color]))}
      {group("Priority", Object.entries(PRIORITY))}
      {group("Modules", [["Tasks", MODULE_COLOR["/tasks"]], ["Log Sheet", MODULE_COLOR["/logsheet"]], ["Marketing", MODULE_COLOR["/marketing"]], ["Broadcast", MODULE_COLOR["/broadcast"]], ["Recruitment", MODULE_COLOR["/recruitment"]], ["Attendance", MODULE_COLOR["/attendance"]], ["Payroll", MODULE_COLOR["/payroll"]], ["Performance", MODULE_COLOR["/performance"]]])}
    </details>
  );
}
