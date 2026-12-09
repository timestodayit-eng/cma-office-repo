// One colour system for the whole app. Each kind of thing has its own colour family, so a
// person can tell at a glance what something is (which company, which module) and how it
// stands (done, in progress, waiting, late). Shown to staff in Settings → Colour guide.

/** The 3 agencies. Cool family: indigo, teal, pink. */
export const COMPANY_COLOR: Record<string, string> = { CI: "#4f46e5", CM: "#0d9488", SM: "#db2777" };
export const companyColor = (short?: string | null) => COMPANY_COLOR[short ?? ""] ?? "#64748b";

/** Work status. Traffic-light family, used the same way on every screen. */
export const STATUS = {
  done: { label: "Done", color: "#16a34a" },
  progress: { label: "In progress", color: "#0284c7" },
  turn: { label: "Your turn", color: "#d97706" },
  waiting: { label: "Waiting", color: "#d97706" },
  late: { label: "Late", color: "#dc2626" },
  scheduled: { label: "Scheduled", color: "#64748b" },
} as const;

/** Request types: each its own colour. */
export const REQUEST_TYPE: Record<string, { label: string; color: string; icon: string }> = {
  REVIEW: { label: "Review", color: "#0284c7", icon: "👁" },
  QC: { label: "QC", color: "#7c3aed", icon: "✔" },
  MODIFY: { label: "Modify", color: "#ea580c", icon: "✎" },
  APPROVAL: { label: "Approval", color: "#16a34a", icon: "★" },
  RAW_FILE: { label: "Raw file", color: "#0891b2", icon: "⬆" },
  CUSTOM: { label: "Custom", color: "#64748b", icon: "✉" },
};

/** Priority (Log Sheet, tasks). */
export const PRIORITY: Record<string, string> = { High: "#dc2626", Medium: "#d97706", Low: "#16a34a" };

/** Every module keeps its own colour in the side menu, the Modules grid and its page. */
export const MODULE_COLOR: Record<string, string> = {
  "/": "#4f46e5",
  "/tasks": "#2563eb",
  "/command": "#7c3aed",
  "/notices": "#e11d48",
  "/mytime": "#0284c7",
  "/profile": "#475569",
  "/logsheet": "#16a34a",
  "/marketing": "#db2777",
  "/broadcast": "#ea580c",
  "/recruitment": "#0d9488",
  "/users": "#334155",
  "/requests": "#0891b2",
  "/settings": "#64748b",
  "/attendance": "#059669",
  "/payroll": "#ca8a04",
  "/performance": "#9333ea",
  "/monitor": "#b45309",
  "/notifications": "#6366f1",
  "/more": "#4f46e5",
};
export const moduleColor = (href: string) => MODULE_COLOR[href] ?? MODULE_COLOR["/" + href.split("/")[1]] ?? "#4f46e5";
