"use client";

import { useEffect, useMemo, useState } from "react";
import type { DayPlan, Item } from "@/lib/derive/derive";
import type { Assignment, EntryDraft } from "@/lib/submit";
import HoursInput from "./HoursInput";
import type { PostedInfo, Project, Task } from "./DayCards";

type Props = {
  day: DayPlan;
  items: Item[];
  capacity: number;
  projects: Project[];
  assignments: Record<string, Assignment>;
  minutesOf: (item: Item) => number;
  trimmedFrom: Record<string, number>;
  recents: Assignment[];
  entries: EntryDraft[];
  posted?: PostedInfo;
  onPosted: (info: PostedInfo) => void;
  onUndone: () => void;
  onAssign: (ids: string[], a: Assignment) => void;
  onUnassign: (id: string) => void;
  onMinutes: (id: string, minutes: number) => void;
  onAddManual: (item: Item) => void;
  onRemoveManual: (id: string) => void;
};

const SOURCE_LABEL: Record<Item["source"], string> = { git: "Branch", ticket: "Ticket", pr: "Review", meeting: "Meeting", timeoff: "Time off" };
const fmtH = (m: number) => `${Math.round((m / 60) * 100) / 100}h`;

function dayTitle(date: string) {
  return new Date(`${date}T12:00:00`).toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric", year: "numeric" });
}

export default function DayCard(p: Props) {
  const { day, items, capacity, assignments, minutesOf } = p;
  const unassignedAll = items.filter((i) => !assignments[i.id]);
  // Branch entries fully trimmed away by fixed time are hidden (remove the fixed entry to restore).
  const unassigned = unassignedAll.filter((i) => minutesOf(i) > 0);
  const hidden = unassignedAll.length - unassigned.length;
  const assigned = items.filter((i) => assignments[i.id]);
  const assignedMin = assigned.reduce((s, i) => s + minutesOf(i), 0);
  const unassignedMin = unassigned.reduce((s, i) => s + minutesOf(i), 0);
  // Time in the day that neither an assigned nor an unassigned entry accounts for.
  const unfilledMin = Math.max(0, capacity - assignedMin - unassignedMin);

  const [selected, setSelected] = useState<Set<string>>(new Set());
  const selectedIds = unassigned.filter((i) => selected.has(i.id)).map((i) => i.id);
  const toggle = (id: string) =>
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  // ---- task picker ----
  const [projectText, setProjectText] = useState("");
  const [tasks, setTasks] = useState<Task[]>([]);
  const [taskId, setTaskId] = useState<number | "">("");
  const [taskError, setTaskError] = useState<string | null>(null);
  const project = useMemo(() => p.projects.find((x) => x.name === projectText), [p.projects, projectText]);

  useEffect(() => {
    if (!project) return;
    let live = true;
    void fetch(`/api/bigtime/tasks?project=${project.id}`, { cache: "no-store" })
      .then((r) => r.json() as Promise<{ tasks?: Task[]; error?: string }>)
      .then((j) => {
        if (!live) return;
        if (j.error) return setTaskError(j.error);
        setTaskError(null);
        setTasks(j.tasks ?? []);
        setTaskId(j.tasks?.length === 1 ? j.tasks[0].id : "");
      });
    return () => {
      live = false;
    };
  }, [project]);

  const chosen: Assignment | null =
    project && taskId !== ""
      ? { projectId: project.id, projectName: project.name, taskId, taskName: tasks.find((t) => t.id === taskId)?.name ?? "" }
      : null;

  const assign = (a: Assignment) => {
    if (!selectedIds.length) return;
    p.onAssign(selectedIds, a);
    setSelected(new Set());
  };

  // ---- grouped assigned entries ----
  const groupMap = new Map<number, { a: Assignment; items: Item[] }>();
  for (const i of assigned) {
    const a = assignments[i.id];
    const g = groupMap.get(a.taskId) ?? { a, items: [] };
    g.items.push(i);
    groupMap.set(a.taskId, g);
  }
  const groups = [...groupMap.values()];

  // ---- manual entry ----
  const [adding, setAdding] = useState(false);
  const [mTitle, setMTitle] = useState("");
  const [mMinutes, setMMinutes] = useState(60); // stored as minutes, shown as hours
  const [mTicket, setMTicket] = useState("");
  const addManual = () => {
    if (!mTitle.trim() || mMinutes <= 0) return;
    p.onAddManual({
      id: `manual:${day.date}:${Date.now()}`,
      source: "meeting",
      title: mTitle.trim(),
      minutes: mMinutes,
      date: day.date,
      ticket: mTicket.trim().replace(/^#/, "") || undefined,
      meta: { manual: 1 },
    });
    setMTitle("");
    setMTicket("");
    setAdding(false);
  };

  const locked = Boolean(p.posted);
  // ---- posting this day to BigTime (unsubmitted entries) ----
  type Phase = "idle" | "checking" | "confirm" | "posting" | "undo" | "undoing";
  const [phase, setPhase] = useState<Phase>("idle");
  const [postError, setPostError] = useState<string | null>(null);
  const body = (dryRun: boolean) =>
    JSON.stringify({
      dryRun,
      // Number(): assignments saved earlier may carry string ids.
      entries: p.entries.map((e) => ({ date: e.date, projectId: Number(e.projectId), taskId: Number(e.taskId), hours: e.hours, notes: e.notes })),
    });
  const call = async (url: string, payload: string) => {
    const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: payload });
    const j = (await res.json()) as Record<string, unknown> & { error?: string };
    if (!res.ok) throw new Error(j.error ?? `Request failed (${res.status}).`);
    return j;
  };
  const review = async () => {
    setPostError(null);
    setPhase("checking");
    try {
      await call("/api/bigtime/post", body(true));
      setPhase("confirm");
    } catch (e) {
      setPostError((e as Error).message);
      setPhase("idle");
    }
  };
  const post = async () => {
    setPhase("posting");
    try {
      const j = await call("/api/bigtime/post", body(false));
      p.onPosted({ sids: j.sids as number[], at: new Date().toISOString(), hours: p.entries.reduce((s, e) => s + e.hours, 0), unsubmitted: j.unsubmitted as boolean });
      setPhase("idle");
    } catch (e) {
      setPostError((e as Error).message);
      setPhase("idle");
    }
  };
  const undo = async () => {
    if (!p.posted) return;
    setPhase("undoing");
    try {
      await call("/api/bigtime/undo", JSON.stringify({ date: day.date, sids: p.posted.sids }));
      p.onUndone();
      setPostError(null);
    } catch (e) {
      setPostError((e as Error).message);
    }
    setPhase("idle");
  };

  const state = assignedMin >= capacity ? (assignedMin > capacity ? "over" : "full") : "short";

  return (
    <article className="card">
      <header className="cardHead">
        <h3>{dayTitle(day.date)}</h3>
        <span className={`pill ${state}`}>{fmtH(assignedMin)} / {fmtH(capacity)} assigned</span>
      </header>

      <div className="cols">
        <section className="col">
          <div className="colHead">
            <strong>Activity</strong>
            <span>
              <button className="linkish" onClick={() => setSelected(new Set(unassigned.map((i) => i.id)))}>Select all</button>
              <button className="linkish" onClick={() => setSelected(new Set())}>Clear</button>
            </span>
          </div>
          {unassigned.length === 0 && <p className="muted">{items.length ? "Everything is assigned." : "No activity found for this day."}</p>}
          <ul className="items">
            {unassigned.map((i) => (
              <li key={i.id} className="item">
                <input type="checkbox" disabled={locked} checked={selected.has(i.id)} onChange={() => toggle(i.id)} aria-label={`Select ${i.title}`} />
                <div className="itemBody">
                  <span className="itemTitle">
                    <span className={`badge ${i.source}`}>{i.meta.manual ? "Manual" : SOURCE_LABEL[i.source]}</span> {i.title}
                  </span>
                  <span className="msg">
                    {typeof i.meta.repo === "string" && i.meta.repo}
                    {i.ticket && ` · #${i.ticket}`}
                    {p.trimmedFrom[i.id] !== undefined && (
                      <span className="trimNote" title="Cut back to make room for other entries today. Edit the hours to pin them."> · trimmed from {fmtH(p.trimmedFrom[i.id])}</span>
                    )}
                  </span>
                </div>
                <HoursInput minutes={minutesOf(i)} onCommit={(m) => p.onMinutes(i.id, m)} />
                <span className="msg">h</span>
                {i.meta.manual ? (
                  <button className="x" onClick={() => p.onRemoveManual(i.id)} aria-label="Delete entry" title="Delete this manual entry">×</button>
                ) : null}
              </li>
            ))}
          </ul>
          {adding ? (
            <div className="addForm">
              <input placeholder="What did you work on?" value={mTitle} onChange={(e) => setMTitle(e.target.value)} />
              <HoursInput minutes={mMinutes} onCommit={setMMinutes} /> <span className="msg">h</span>
              <input className="ticket" placeholder="#ticket" value={mTicket} onChange={(e) => setMTicket(e.target.value)} />
              <button className="primary" onClick={addManual}>Add</button>
              <button onClick={() => setAdding(false)}>Cancel</button>
            </div>
          ) : (
            !locked && <button
                className="addBtn"
                onClick={() => {
                  // Nothing left to assign but the day is short: offer the remaining hours.
                  setMMinutes(unassigned.length === 0 && unfilledMin > 0 ? unfilledMin : 60);
                  setAdding(true);
                }}
              >
                + Add entry
              </button>
          )}
        </section>

        <section className="col">
          <div className="colHead"><strong>BigTime</strong></div>
          <div className="picker">
            <input
              list={`projects-${day.date}`}
              placeholder="Project (type to search)…"
              value={projectText}
              onChange={(e) => {
                setProjectText(e.target.value);
                setTasks([]);
                setTaskId("");
              }}
            />
            <datalist id={`projects-${day.date}`}>
              {p.projects.map((x) => <option key={x.id} value={x.name} />)}
            </datalist>
            <select value={taskId} disabled={!project || tasks.length === 0} onChange={(e) => setTaskId(e.target.value ? Number(e.target.value) : "")}>
              <option value="">{project ? (tasks.length ? "Task…" : "Loading tasks…") : "Task"}</option>
              {tasks.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
            <button className="primary" disabled={locked || !chosen || selectedIds.length === 0} onClick={() => chosen && assign(chosen)}>
              Assign {selectedIds.length || ""} selected
            </button>
          </div>
          {taskError && <p className="msg err">{taskError}</p>}
          {p.recents.length > 0 && (
            <div className="chips">
              {p.recents.map((r) => (
                <button key={r.taskId} className="chip" disabled={selectedIds.length === 0} onClick={() => assign(r)} title={`${r.projectName} › ${r.taskName}`}>
                  {r.projectName.split(" - ").pop()} › {r.taskName}
                </button>
              ))}
            </div>
          )}
          {groups.length === 0 && <p className="muted">Nothing assigned yet. Check entries on the left, pick a project and task, then Assign.</p>}
          {groups.map((g) => (
            <div key={g.a.taskId} className="group">
              <div className="groupHead">
                <strong>{g.a.projectName} › {g.a.taskName}</strong>
                <span>{fmtH(g.items.reduce((s, i) => s + minutesOf(i), 0))}</span>
              </div>
              <ul className="items">
                {g.items.map((i) => (
                  <li key={i.id} className="item">
                    <div className="itemBody"><span className="itemTitle">{i.title}</span></div>
                    <span className="msg">{fmtH(minutesOf(i))}</span>
                    {!locked && <button className="x" onClick={() => p.onUnassign(i.id)} aria-label="Remove from task" title="Remove (back to the left)">×</button>}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </section>
      </div>

      <footer className="cardFoot">
        <span>Total assigned to BigTime: <strong>{fmtH(assignedMin)}</strong> of {fmtH(capacity)}</span>
        <span> · Unassigned: <strong>{fmtH(unassignedMin)}</strong> of {fmtH(capacity)}</span>
        {unfilledMin > 0 && <span className="msg"> · {fmtH(unfilledMin)} more needs an entry (use + Add entry)</span>}
        {assignedMin > capacity && <span className="err"> · over by {fmtH(assignedMin - capacity)}</span>}
        <div className="postRow">
          {p.posted ? (
            <>
              {p.posted.unsubmitted === false ? (
                <span className="err">⚠ Posted, but BigTime reports these entries as SUBMITTED ({p.posted.sids.length}, {p.posted.hours}h). Check them in BigTime.</span>
              ) : (
                <span className="ok">✓ Posted to BigTime as unsubmitted ({p.posted.sids.length} {p.posted.sids.length === 1 ? "entry" : "entries"}, {p.posted.hours}h). Review and submit the timesheet in BigTime.</span>
              )}
              {phase === "undo" ? (
                <>
                  <button className="danger" onClick={() => void undo()}>Yes, delete these {p.posted.sids.length} entries from BigTime</button>
                  <button onClick={() => setPhase("idle")}>Keep</button>
                </>
              ) : (
                <button disabled={phase === "undoing"} onClick={() => setPhase("undo")}>{phase === "undoing" ? "Removing…" : "Undo post"}</button>
              )}
            </>
          ) : phase === "confirm" || phase === "posting" ? (
            <div className="confirm">
              <strong>Create {p.entries.length === 1 ? "this unsubmitted BigTime entry" : `these ${p.entries.length} unsubmitted BigTime entries`} for {day.date}?</strong>
              <ul>
                {p.entries.map((e) => (
                  <li key={e.taskId}>{e.projectName} › {e.taskName} — {e.hours}h<div className="msg notes">{e.notes}</div></li>
                ))}
              </ul>
              <span className="msg">BigTime has no hours on this day yet. Entries are created unsubmitted, so you can still edit or delete them in BigTime.</span>
              <div>
                <button className="primary" disabled={phase === "posting"} onClick={() => void post()}>{phase === "posting" ? "Posting…" : `Post ${p.entries.length} ${p.entries.length === 1 ? "entry" : "entries"}`}</button>
                <button disabled={phase === "posting"} onClick={() => setPhase("idle")}>Cancel</button>
              </div>
            </div>
          ) : assignedMin >= capacity && p.entries.length > 0 ? (
            <button disabled={phase === "checking"} onClick={() => void review()}>{phase === "checking" ? "Checking BigTime…" : "Post this day to BigTime…"}</button>
          ) : null}
          {postError && <div className="err">{postError}</div>}
        </div>
        {hidden > 0 && <div className="msg">{hidden} entr{hidden === 1 ? "y was" : "ies were"} trimmed to 0h and hidden; remove or shrink the other entries to bring {hidden === 1 ? "it" : "them"} back.</div>}
        {day.warnings.map((w) => <div key={w} className="msg">{w}</div>)}
      </footer>
    </article>
  );
}
