import Link from "next/link";
import { prisma } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { fmtDay, fmtTime, todayDhaka } from "@/lib/format";
import { myOpenTasks, myComingTasks } from "@/lib/queries";
import { myBroadcast, officerOf } from "@/lib/broadcast";
import { TaskCard, Flash } from "@/components/TaskCard";
import { BcCard } from "@/components/BcCard";
import { OwnTasks } from "@/components/OwnTasks";
import { Icon } from "@/components/Nav";
import { COMPANY_COLOR, REQUEST_TYPE, STATUS } from "@/lib/colors";
import { ReqTag, ColourGuide } from "@/components/Tags";

export default async function Home({ searchParams }: { searchParams: Promise<{ denied?: string; e?: string; ok?: string }> }) {
  const u = await requireUser();
  const sp = await searchParams;
  const today = todayDhaka();
  const mgr = u.has("assign");
  const [open, coming, reqs, sent, bc, work] = await Promise.all([
    myOpenTasks(u.id),
    myComingTasks(u.id),
    prisma.request.findMany({ where: { toId: u.id, status: "OPEN" }, include: { from: true }, orderBy: { createdAt: "desc" }, take: 5 }),
    prisma.request.findMany({ where: { fromId: u.id }, include: { to: true }, orderBy: { createdAt: "desc" }, take: 2 }),
    u.can("broadcast") ? myBroadcast(u.id) : [],
    mgr
      ? prisma.interview.findMany({
          where: { tasks: { some: {} } },
          include: { company: true, tasks: { include: { assignee: true }, orderBy: { order: "asc" } } },
          orderBy: { interviewDate: "asc" },
          take: 60,
        })
      : [],
  ]);
  const officers = bc.length ? await officerOf([...new Set(bc.map((g) => g.company.id))]) : new Map();
  const simple = mgr ? await prisma.task.findMany({ where: { chain: null, status: { in: ["TODO", "IN_PROGRESS"] } }, include: { assignee: true }, orderBy: { dueDate: "asc" }, take: 20 }) : [];
  const late = open.filter((t) => t.dueDate && t.dueDate < today).length;
  const lateAll = mgr ? await prisma.task.count({ where: { status: { in: ["TODO", "IN_PROGRESS"] }, dueDate: { lt: today } } }) : late;
  const reqCount = mgr || reqs.length >= 5 ? await prisma.request.count({ where: { toId: u.id, status: "OPEN" } }) : reqs.length;

  // Each interview's place in its video chain: the step now open, done, late or not started.
  const rows = work.map((iv) => {
    const cur = iv.tasks.find((t) => t.status === "TODO" || t.status === "IN_PROGRESS");
    const doneSteps = iv.tasks.filter((t) => t.status === "DONE" || t.status === "SKIPPED").length;
    const done = !cur && doneSteps === iv.tasks.length;
    const isLate = !!cur?.dueDate && cur.dueDate < today;
    return { iv, cur, done, isLate, doneSteps };
  });
  // Company summary for managers: what is coming, what is in video work and what is late, per agency.
  const in14 = new Date(today.getTime() + 14 * 86400_000);
  const companies = mgr ? await prisma.company.findMany({ orderBy: { name: "asc" } }) : [];
  const coSum = companies.map((c) => {
    const mine = rows.filter((r) => r.iv.companyId === c.id);
    const upcoming = mine.filter((r) => r.iv.interviewDate >= today && r.iv.interviewDate <= in14);
    return {
      c,
      upcoming: upcoming.length,
      active: mine.filter((r) => r.cur).length,
      late: mine.filter((r) => r.isLate).length,
      next: mine.filter((r) => r.iv.interviewDate >= today).sort((a, b) => +a.iv.interviewDate - +b.iv.interviewDate)[0],
    };
  });
  const hour = Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Dhaka", hour: "numeric", hourCycle: "h23" }).format(new Date()));
  const hello = hour < 12 ? "Shuprobhat" : hour < 17 ? "Shubho dupur" : "Shubho shondha";

  // The newest notice of the last 7 days stays on top of Home, also after it was ticked as read.
  const notice = await prisma.notice.findFirst({
    where: { createdAt: { gte: new Date(Date.now() - 7 * 86400_000) }, OR: [{ senderId: u.id }, { reads: { some: { userId: u.id } } }] },
    orderBy: { createdAt: "desc" }, include: { sender: { select: { name: true } } },
  });
  return (
    <>
      {sp.denied && <div className="err">You do not have access to that module.</div>}
      <section className="hero">
        <div className="hero-txt">
          <span className="hero-date">{fmtDay(today, { weekday: "long", day: "numeric", month: "long", year: "numeric" })}</span>
          <h1 className="h1">{hello}, {u.shortName ?? u.name.split(" ").slice(-1)[0]} 👋</h1>
          <span className="hint">{open.length ? `${open.length} step${open.length > 1 ? "s" : ""} waiting for you${late ? `, ${late} late` : ""}.` : "Nothing is waiting for you right now."}</span>
        </div>
        <div className="qa">
          {u.can("interviews", "EDIT") && <Link href="/interviews/new" className="qa-b" style={{ "--c": "#4f46e5" } as React.CSSProperties}><span className="qa-i"><Icon name="recruit" /></span>New interview</Link>}
          {mgr && <Link href="/tasks/new" className="qa-b" style={{ "--c": "#2563eb" } as React.CSSProperties}><span className="qa-i"><Icon name="tasks" /></span>New task</Link>}
          <Link href="/requests?new=1" className="qa-b" style={{ "--c": "#0891b2" } as React.CSSProperties}><span className="qa-i"><Icon name="requests" /></span>Send request</Link>
          <Link href="/command" className="qa-b" style={{ "--c": "#7c3aed" } as React.CSSProperties}><span className="qa-i"><Icon name="command" /></span>Ask AI</Link>
        </div>
      </section>
      <Flash sp={sp} />
      {notice && (
        <Link href="/notices" className="notice-strip">
          <span className="ns-i"><Icon name="bell" /></span>
          <span className="grow"><span className="small muted">Notice · {notice.sender.name} · {fmtTime(notice.createdAt)}</span>
            <b style={{ overflowWrap: "anywhere" }}>{notice.title}</b>
            <span className="small" style={{ overflowWrap: "anywhere" }}>{notice.body.length > 140 ? notice.body.slice(0, 140) + "…" : notice.body}</span></span>
        </Link>
      )}
      <div className="kpis">
        <Link href="/tasks" className="kpi" style={{ "--c": STATUS.turn.color } as React.CSSProperties}><span className="kpi-i"><Icon name="tasks" /></span><span><b>{open.length}</b><span>My turn</span></span></Link>
        <Link href="/tasks?tab=coming" className="kpi" style={{ "--c": "#7c3aed" } as React.CSSProperties}><span className="kpi-i"><Icon name="clock" /></span><span><b>{coming.length}</b><span>Coming next</span></span></Link>
        <Link href="/tasks" className={`kpi${lateAll ? " alert" : ""}`} style={{ "--c": STATUS.late.color } as React.CSSProperties}><span className="kpi-i"><Icon name="bell" /></span><span><b>{lateAll}</b><span>{mgr ? "Late · team" : "Late"}</span></span></Link>
        <Link href="/requests" className="kpi" style={{ "--c": "#0891b2" } as React.CSSProperties}><span className="kpi-i"><Icon name="requests" /></span><span><b>{reqCount}</b><span>Requests for me</span></span></Link>
      </div>

      {mgr && coSum.length > 0 && (
        <>
          <div className="h2">Companies <small><Link href="/recruitment">Recruitment ›</Link></small></div>
          <div className="cos">
            {coSum.map(({ c, upcoming, active, late: cl, next }) => (
              <Link key={c.id} href="/recruitment" className="cocard" style={{ "--c": COMPANY_COLOR[c.short] ?? "#64748b" } as React.CSSProperties}>
                <span className="co-h"><span className="co-av">{c.short}</span><b>{c.name}</b></span>
                <span className="co-n">
                  <span><b>{upcoming}</b>Interviews in 14 days</span>
                  <span><b>{active}</b>In video work</span>
                  <span className={cl ? "bad" : ""}><b>{cl}</b>Late</span>
                </span>
                <span className="small muted">{next ? `Next: ${next.iv.title} · ${fmtDay(next.iv.interviewDate)}` : "No interview coming"}</span>
              </Link>
            ))}
          </div>
        </>
      )}

      <div className="dash">
        <div className="dash-main">
          <div className="h2">Do now <small>{open.length ? <Link href="/tasks">See all</Link> : "All clear"}</small></div>
          {open.length ? (
            <div className="grid">{open.slice(0, 4).map((t) => <TaskCard key={t.id} t={t} today={today} mine />)}</div>
          ) : (
            <div className="empty"><b>Nothing waiting for you</b>You get a notification when your step starts.</div>
          )}

          {bc.length > 0 && (
            <>
              <div className="h2">Call broadcast to send <small>{bc.length}</small></div>
              <div className="grid">{bc.map((g) => <BcCard key={g.key} g={g} today={today} officer={officers.get(g.company.id)} meId={u.id} canEdit back="/" />)}</div>
            </>
          )}

          {mgr ? (
            <>
              <div className="h2">All work <small>{work.length + simple.length} items</small></div>
              {work.length + simple.length === 0 && <div className="empty">No work yet. Add an interview and its whole timeline is made automatically.</div>}
              {work.length + simple.length > 0 && <div className="list">
                {rows.map(({ iv, cur, done, isLate, doneSteps }) => (
                  <Link key={iv.id} href={`/interviews/${iv.id}`} className="li wrow" style={{ "--c": COMPANY_COLOR[iv.company.short] ?? "#64748b" } as React.CSSProperties}>
                    <span className="datebox"><b>{fmtDay(iv.interviewDate, { day: "numeric" })}</b><span>{fmtDay(iv.interviewDate, { month: "short" })}</span></span>
                    <span className="grow"><b><span className="co-dot" />{iv.company.name.split(" ")[0]} · {iv.title}</b>
                      <span>{done ? "Ads finished" : cur ? `${cur.title} · ${cur.assignee?.name ?? (cur.pool ? "Company editors" : "Nobody set")}` : `Video work starts ${fmtDay(iv.tasks[0]?.startDate)}`}</span>
                      <span className="mini"><i style={{ width: `${Math.round((doneSteps / Math.max(1, iv.tasks.length)) * 100)}%` }} className={done ? "ok" : isLate ? "bad" : ""} /></span></span>
                    {done ? <span className="pill p-good">Done</span> : isLate ? <span className="pill p-bad">Late</span> : cur ? <span className="pill p-pri">Step {cur.order}/{iv.tasks.length}</span> : <span className="pill p-grey">Scheduled</span>}
                  </Link>
                ))}
                {simple.map((t) => (
                  <Link key={t.id} href={`/tasks/${t.id}`} className="li wrow" style={{ "--c": "#2563eb" } as React.CSSProperties}>
                    <span className="datebox"><b>{t.dueDate ? fmtDay(t.dueDate, { day: "numeric" }) : "·"}</b><span>{t.dueDate ? fmtDay(t.dueDate, { month: "short" }) : "task"}</span></span>
                    <span className="grow"><b>{t.title}</b><span>{t.assignee?.name ?? "Nobody set"}</span></span>
                    {t.dueDate && t.dueDate < today ? <span className="pill p-bad">Late</span> : <span className="pill p-pri">Task</span>}
                  </Link>
                ))}
              </div>}
            </>
          ) : coming.length > 0 && (
            <>
              <div className="h2">Coming to me</div>
              <div className="grid">{coming.slice(0, 6).map((t) => <TaskCard key={t.id} t={t} today={today} />)}</div>
            </>
          )}
        </div>

        <aside className="dash-side">
          <div className="h2">Requests for you <small>{reqs.length ? <Link href="/requests">See all</Link> : "None"}</small></div>
          {reqs.length ? (
            <div className="list">
              {reqs.map((r) => (
                <Link key={r.id} href={`/requests?open=${r.id}`} className="li rq" style={{ "--c": REQUEST_TYPE[r.type]?.color } as React.CSSProperties}>
                  <span className="grow"><span className="row" style={{ gap: 6 }}><ReqTag type={r.type} /><span className="small muted">{fmtTime(r.createdAt)}</span></span>
                    <b>{r.from.name}</b><span>{r.message}</span></span>
                </Link>
              ))}
            </div>
          ) : <div className="empty small">No open requests.</div>}

          <OwnTasks userId={u.id} short />

          {sent.length > 0 && (
            <>
              <div className="h2">Requests I sent <small><Link href="/requests">See all</Link></small></div>
              <div className="list">
                {sent.map((r) => (
                  <Link key={r.id} href={`/requests?open=${r.id}`} className="li rq" style={{ "--c": REQUEST_TYPE[r.type]?.color } as React.CSSProperties}>
                    <span className="grow"><span className="row" style={{ gap: 6 }}><ReqTag type={r.type} /></span><b>To {r.to.name}</b><span>{r.message}</span></span>
                    <span className={`pill ${r.status === "OPEN" ? "p-amber" : "p-good"}`}>{r.status === "OPEN" ? "Waiting" : "Answered"}</span>
                  </Link>
                ))}
              </div>
            </>
          )}
          <ColourGuide />
        </aside>
      </div>
    </>
  );
}
