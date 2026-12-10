"use client";

import { useEffect, useMemo, useState } from "react";
import type { DayPlan, Item } from "@/lib/derive/derive";
import type { Assignment } from "@/lib/submit";
import HoursInput from "./HoursInput";
import type { Project, Task } from "./DayCards";

type Props = {
  day: DayPlan;
  items: Item[];
  capacity: number;
  projects: Project[];
  assignments: Record<string, Assignment>;
  minutesOf: (item: Item) => number;
  trimmedFrom: Record<string, number>;
  recents: Assignment[];
  onAssign: (ids: string[], a: Assignment) => void;
  onUnassign: (id: string) => void;
  onMinutes: (id: string, minutes: number) => void;
  onAddManual: (item: Item) => void;
  onRemoveManual: (id: string) => void;
};

const SOURCE_LABEL: Record<Item["source"], string> = { git: "Branch", pr: "Review", meeting: "Meeting", timeoff: "Time off" };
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
                <input type="checkbox" checked={selected.has(i.id)} onChange={() => toggle(i.id)} aria-label={`Select ${i.title}`} />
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
            <button className="addBtn" onClick={() => setAdding(true)}>+ Add entry</button>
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
            <button className="primary" disabled={!chosen || selectedIds.length === 0} onClick={() => chosen && assign(chosen)}>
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
                    <button className="x" onClick={() => p.onUnassign(i.id)} aria-label="Remove from task" title="Remove (back to the left)">×</button>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </section>
      </div>

      <footer className="cardFoot">
        <span>Total assigned to BigTime: <strong>{fmtH(assignedMin)}</strong> of {fmtH(capacity)}</span>
        {assignedMin > capacity && <span className="err"> · over by {fmtH(assignedMin - capacity)}</span>}
        {hidden > 0 && <div className="msg">{hidden} entr{hidden === 1 ? "y was" : "ies were"} trimmed to 0h and hidden; remove or shrink the other entries to bring {hidden === 1 ? "it" : "them"} back.</div>}
        {day.warnings.map((w) => <div key={w} className="msg">{w}</div>)}
      </footer>
    </article>
  );
}
