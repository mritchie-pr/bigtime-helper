"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import type { DayPlan, Item } from "@/lib/derive/derive";
import { buildEntries, type Assignment, type EntryDraft } from "@/lib/submit";
import { effectiveMinutes } from "@/lib/trim";
import DayCard from "./DayCard";
import { useStored } from "./useStored";

export type Project = { id: number; name: string; group?: string };
export type Task = { id: number; name: string };
export type PostedInfo = { sids: number[]; at: string; hours: number; unsubmitted?: boolean };
export type { EntryDraft };

type DaysResponse = { rangeStart: string; rangeEnd: string; lastEntry?: string; days: DayPlan[]; warnings: string[]; error?: string };

const CAPACITY = 480;

async function request(): Promise<{ data?: DaysResponse; projects?: Project[]; error?: string }> {
  try {
    const [d, p] = await Promise.all([
      fetch("/api/days", { cache: "no-store" }).then((r) => r.json() as Promise<DaysResponse>),
      fetch("/api/bigtime/projects", { cache: "no-store" }).then((r) => r.json() as Promise<{ projects?: Project[]; error?: string }>),
    ]);
    if (d.error) return { error: d.error };
    if (p.error) return { error: p.error };
    return { data: d, projects: p.projects ?? [] };
  } catch (e) {
    return { error: (e as Error).message };
  }
}

export default function DayCards() {
  const [data, setData] = useState<DaysResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [projects, setProjects] = useState<Project[]>([]);
  const [assignments, setAssignments] = useStored<Record<string, Assignment>>("bth:assignments", {});
  const [manual, setManual] = useStored<Item[]>("bth:manual", []);
  const [minuteEdits, setMinuteEdits] = useStored<Record<string, number>>("bth:minutes", {});
  const [frozen, setFrozen] = useStored<Record<string, number>>("bth:frozen", {});
  const [posted, setPosted] = useStored<Record<string, PostedInfo>>("bth:posted", {});
  const [recents, setRecents] = useStored<Assignment[]>("bth:recents", []);
  const [showDryRun, setShowDryRun] = useState(false);

  const apply = useCallback((r: { data?: DaysResponse; projects?: Project[]; error?: string }) => {
    if (r.error) return setError(r.error);
    setData(r.data ?? null);
    setProjects(r.projects ?? []);
  }, []);

  useEffect(() => {
    void request().then(apply);
  }, [apply]);

  const load = () => {
    setData(null);
    setError(null);
    void request().then(apply);
  };

  const days = useMemo(
    () =>
      (data?.days ?? []).map((d) => ({
        day: d,
        items: [...d.items, ...manual.filter((m) => m.date === d.date)],
      })),
    [data, manual],
  );

  // Manual and other fixed entries trim the still-unassigned, unedited branch entries.
  const eff = useMemo(() => {
    const minutes: Record<string, number> = {};
    const trimmedFrom: Record<string, number> = {};
    for (const { day, items } of days) {
      const r = effectiveMinutes({
        items,
        capacity: day.capacity || CAPACITY,
        isAssigned: (id) => Boolean(assignments[id]),
        frozen,
        edits: minuteEdits,
      });
      Object.assign(minutes, r.minutes);
      Object.assign(trimmedFrom, r.trimmedFrom);
    }
    return { minutes, trimmedFrom };
  }, [days, assignments, frozen, minuteEdits]);
  const minutesOf = useCallback((i: Item) => eff.minutes[i.id] ?? i.minutes, [eff]);

  const assignedFor = (items: Item[]) =>
    items.filter((i) => assignments[i.id]).reduce((s, i) => s + minutesOf(i), 0);

  // Days already posted to BigTime no longer count toward the bottom Submit.
  const pendingDays = days.filter(({ day }) => !posted[day.date]);
  const shortDays = pendingDays.filter(({ day, items }) => assignedFor(items) < day.capacity);
  const entries = useMemo(
    () => buildEntries(days.flatMap((d) => d.items), assignments, minutesOf),
    [days, assignments, minutesOf],
  );
  const pendingEntries = entries.filter((e) => !posted[e.date]);
  const postedCount = days.length - pendingDays.length;

  if (error) {
    return (
      <section className="panel">
        <p className="msg">Could not load days: {error}</p>
        <button onClick={load}>Retry</button>
      </section>
    );
  }
  if (!data) return <p className="muted">Loading days from GitHub and BigTime (this can take about 30 seconds)…</p>;
  if (!days.length) return <p className="muted">Nothing to fill in: BigTime is up to date through {data.lastEntry}.</p>;

  return (
    <>
      <p className="muted rangeLine">
        Last BigTime entry: {data.lastEntry ?? "none found"} · filling {data.rangeStart} to {data.rangeEnd}
        {data.warnings.length > 0 && ` · ${data.warnings.length} warning(s) loading GitHub data`}
        <button className="linkish" onClick={load}>Reload</button>
      </p>
      {days.map(({ day, items }) => (
        <DayCard
          key={day.date}
          day={day}
          items={items}
          capacity={day.capacity || CAPACITY}
          projects={projects}
          assignments={assignments}
          minutesOf={minutesOf}
          trimmedFrom={eff.trimmedFrom}
          recents={recents}
          entries={entries.filter((e) => e.date === day.date)}
          posted={posted[day.date]}
          onPosted={(info) => setPosted((prev) => ({ ...prev, [day.date]: info }))}
          onUndone={() =>
            setPosted((prev) => {
              const next = { ...prev };
              delete next[day.date];
              return next;
            })
          }
          onAssign={(ids, a) => {
            // Assigning locks the hours that were showing at that moment.
            const byId = new Map(items.map((i) => [i.id, i]));
            setFrozen((prev) => ({ ...prev, ...Object.fromEntries(ids.map((id) => [id, minutesOf(byId.get(id)!)])) }));
            setAssignments((prev) => ({ ...prev, ...Object.fromEntries(ids.map((id) => [id, a])) }));
            setRecents((prev) => [a, ...prev.filter((r) => r.taskId !== a.taskId)].slice(0, 6));
          }}
          onUnassign={(id) => {
            setFrozen((prev) => {
              const next = { ...prev };
              delete next[id];
              return next;
            });
            setAssignments((prev) => {
              const next = { ...prev };
              delete next[id];
              return next;
            });
          }}
          onMinutes={(id, m) => setMinuteEdits((prev) => ({ ...prev, [id]: m }))}
          onAddManual={(item) => setManual((prev) => [...prev, item])}
          onRemoveManual={(id) => {
            setManual((prev) => prev.filter((m) => m.id !== id));
            setFrozen((prev) => {
              const next = { ...prev };
              delete next[id];
              return next;
            });
            setAssignments((prev) => {
              const next = { ...prev };
              delete next[id];
              return next;
            });
          }}
        />
      ))}

      <section className="panel submitBar">
        <button className="primary" disabled={pendingDays.length === 0 || shortDays.length > 0} onClick={() => setShowDryRun((v) => !v)}>
          Submit
        </button>
        <span className="msg">
          {pendingDays.length === 0
            ? "All days have been posted to BigTime."
            : shortDays.length > 0
              ? `${shortDays.length} day(s) still under 8h: ${shortDays.map((s) => s.day.date.slice(5)).join(", ")}`
              : "All remaining days are at 8h. Review the entries below."}
          {postedCount > 0 && ` (${postedCount} day(s) already posted and excluded.)`}
        </span>
        {showDryRun && (
          <div className="dryRun">
            <strong>Dry run of everything: for now, post one day at a time with the button on each card. The days not yet posted would create:</strong>
            <table>
              <thead>
                <tr><th>Date</th><th>Project › Task</th><th>Hours</th><th>Note</th></tr>
              </thead>
              <tbody>
                {pendingEntries.map((e) => (
                  <tr key={`${e.date}|${e.taskId}`}>
                    <td>{e.date}</td>
                    <td>{e.projectName} › {e.taskName}</td>
                    <td>{e.hours}</td>
                    <td className="notes">{e.notes}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}
