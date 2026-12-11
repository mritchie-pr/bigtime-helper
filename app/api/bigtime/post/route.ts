import { NextResponse } from "next/server";
import { BigTimeError, buildPayloads, createEntries, loggedHours, type NewEntry } from "@/lib/services/bigtime";
import { todayLocal } from "@/lib/localtime";

// POST { entries: NewEntry[], dryRun?: boolean }  (one day per call)
// Creates UNSUBMITTED BigTime entries. Refuses when BigTime already has hours on that day.
export async function POST(req: Request) {
  let body: { entries?: NewEntry[]; dryRun?: boolean };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON." }, { status: 400 });
  }
  const entries = body.entries ?? [];
  const bad = (m: string) => NextResponse.json({ error: m }, { status: 400 });
  if (!Array.isArray(entries) || entries.length === 0 || entries.length > 30) return bad("1 to 30 entries required.");
  const date = entries[0]?.date;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date ?? "")) return bad("A valid date is required.");
  if (date > todayLocal()) return bad("Cannot post entries for a future date.");
  for (const e of entries) {
    if (e.date !== date) return bad("All entries must be for the same day.");
    if (!Number.isInteger(e.projectId) || e.projectId <= 0 || !Number.isInteger(e.taskId) || e.taskId <= 0) return bad("Invalid project or task.");
    if (!(e.hours > 0 && e.hours <= 24) || Math.round(e.hours * 4) !== e.hours * 4) return bad("Hours must be a positive quarter-hour value.");
    if (typeof e.notes !== "string" || e.notes.length > 1000) return bad("Notes must be a string of at most 1000 characters.");
  }
  try {
    const existing = await loggedHours(date);
    if (existing > 0) {
      return NextResponse.json({ error: `BigTime already has ${existing}h logged on ${date}. Nothing was posted.`, existing }, { status: 409 });
    }
    if (body.dryRun) {
      return NextResponse.json({ dryRun: true, existing, payloads: (await buildPayloads(entries)).map((p) => ({ projectsid: p.projectsid, taskSid: p.taskSid, dt: p.dt, hours_in: p.hours_in, notes: p.notes })) });
    }
    const { sids } = await createEntries(entries);
    const after = await loggedHours(date);
    // BigTime gives unsubmitted entries a negative SID; a positive one would mean it was submitted.
    return NextResponse.json({ posted: sids.length, sids, loggedHours: after, unsubmitted: sids.every((s) => s < 0) });
  } catch (e) {
    const status = e instanceof BigTimeError ? 502 : 500;
    return NextResponse.json({ error: (e as Error).message }, { status });
  }
}
