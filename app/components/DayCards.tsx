"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import type { DayPlan, Item } from "@/lib/derive/derive";
import { buildEntries, type Assignment, type EntryDraft } from "@/lib/submit";
import { effectiveMinutes } from "@/lib/trim";
import { isStaleId } from "@/lib/prune";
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
  type Bulk = { phase: "idle" | "checking" | "review" | "posting"; message?: string; error?: string };
  const [bulk, setBulk] = useState<Bulk>({ phase: "idle" });

  // Once days are behind the last BigTime entry (e.g. after posting), their saved state is
  // no longer needed. Recent tasks are kept. Conservative: ids are matched by the date they contain,
  // with one day of slack, and ids without a date are left alone.
  const prune = useCallback(
    (rangeStart: string) => {
      const stale = (id: string) => isStaleId(id, rangeStart);
      const dropKeys = <T,>(prev: Record<string, T>, drop: (k: string) => boolean) => {
        const keys = Object.keys(prev);
        if (!keys.some(drop)) return prev;
        return Object.fromEntries(keys.filter((k) => !drop(k)).map((k) => [k, prev[k]]));
      };
      setAssignments((prev) => dropKeys(prev, stale));
      setFrozen((prev) => dropKeys(prev, stale));
      setMinuteEdits((prev) => dropKeys(prev, stale));
      setPosted((prev) => dropKeys(prev, (date) => date < rangeStart));
      setManual((prev) => (prev.some((m) => m.date < rangeStart) ? prev.filter((m) => m.date >= rangeStart) : prev));
    },
    [setAssignments, setFrozen, setMinuteEdits, setPosted, setManual],
  );

  const apply = useCallback(
    (r: { data?: DaysResponse; projects?: Project[]; error?: string }) => {
      if (r.error) return setError(r.error);
      setData(r.data ?? null);
      setProjects(r.projects ?? []);
      if (r.data) prune(r.data.rangeStart);
    },
    [prune],
  );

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

  const pendingBody = (date: string, dryRun: boolean) =>
    JSON.stringify({
      dryRun,
      entries: pendingEntries
        .filter((e) => e.date === date)
        // Number(): assignments saved earlier may carry string ids.
        .map((e) => ({ date: e.date, projectId: Number(e.projectId), taskId: Number(e.taskId), hours: e.hours, notes: e.notes })),
    });
  const postJson = async (body: string) => {
    const res = await fetch("/api/bigtime/post", { method: "POST", headers: { "Content-Type": "application/json" }, body });
    const j = (await res.json()) as { error?: string; sids?: number[]; unsubmitted?: boolean };
    if (!res.ok) throw new Error(j.error ?? `Request failed (${res.status}).`);
    return j;
  };

  // Check every pending day first (validation only, nothing is written).
  const reviewAll = async () => {
    setBulk({ phase: "checking" });
    try {
      for (const { day } of pendingDays) {
        try {
          await postJson(pendingBody(day.date, true));
        } catch (e) {
          throw new Error(`${day.date}: ${(e as Error).message}`);
        }
      }
      setBulk({ phase: "review" });
    } catch (e) {
      setBulk({ phase: "idle", error: (e as Error).message });
    }
  };

  // Post one day at a time; stop at the first failure and keep what was already posted.
  const postAll = async () => {
    const done: string[] = [];
    for (const { day } of pendingDays) {
      setBulk({ phase: "posting", message: `Posting ${day.date} (${done.length + 1} of ${pendingDays.length})…` });
      try {
        const j = await postJson(pendingBody(day.date, false));
        const hours = pendingEntries.filter((e) => e.date === day.date).reduce((s, e) => s + e.hours, 0);
        setPosted((prev) => ({ ...prev, [day.date]: { sids: j.sids ?? [], at: new Date().toISOString(), hours, unsubmitted: j.unsubmitted } }));
        done.push(day.date);
      } catch (e) {
        setBulk({
          phase: "idle",
          message: done.length ? `Posted ${done.join(", ")}.` : undefined,
          error: `Stopped at ${day.date}: ${(e as Error).message} Remaining days were not posted.`,
        });
        return;
      }
    }
    setBulk({ phase: "idle", message: `Posted ${done.length} ${done.length === 1 ? "day" : "days"} as unsubmitted entries. Review and submit the timesheet in BigTime.` });
  };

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
        {bulk.phase === "review" || bulk.phase === "posting" ? (
          <div className="dryRun">
            <strong>
              Create {pendingEntries.length} unsubmitted BigTime {pendingEntries.length === 1 ? "entry" : "entries"} across {pendingDays.length} {pendingDays.length === 1 ? "day" : "days"}?
            </strong>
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
            <span className="msg">BigTime has no hours on any of these days. Entries are created unsubmitted, so you can still edit or delete them in BigTime, and the timesheet is never submitted for you. Days post one at a time and it stops at the first problem.</span>
            <div className="bulkButtons">
              <button className="primary" disabled={bulk.phase === "posting"} onClick={() => void postAll()}>
                {bulk.phase === "posting" ? "Posting…" : `Post ${pendingEntries.length} ${pendingEntries.length === 1 ? "entry" : "entries"}`}
              </button>
              <button disabled={bulk.phase === "posting"} onClick={() => setBulk({ phase: "idle" })}>Cancel</button>
            </div>
          </div>
        ) : (
          <button className="primary" disabled={pendingDays.length === 0 || shortDays.length > 0 || bulk.phase === "checking"} onClick={() => void reviewAll()}>
            {bulk.phase === "checking" ? "Checking BigTime…" : "Post all remaining days"}
          </button>
        )}
        <span className="msg">
          {bulk.message ??
            (pendingDays.length === 0
              ? "All days have been posted to BigTime."
              : shortDays.length > 0
                ? `${shortDays.length} day(s) still under 8h: ${shortDays.map((s) => s.day.date.slice(5)).join(", ")}`
                : "All remaining days are at 8h. Nothing is sent until you confirm.")}
          {postedCount > 0 && ` (${postedCount} day(s) already posted and excluded.)`}
        </span>
        {bulk.error && <div className="err">{bulk.error}</div>}
      </section>
    </>
  );
}
