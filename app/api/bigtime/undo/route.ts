import { NextResponse } from "next/server";
import { BigTimeError, deleteEntries, loggedHours } from "@/lib/services/bigtime";

// POST { date, sids } removes unsubmitted entries this app created (verified to be mine, on that date).
export async function POST(req: Request) {
  const body = (await req.json().catch(() => ({}))) as { date?: string; sids?: number[] };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(body.date ?? "") || !Array.isArray(body.sids) || body.sids.length === 0 || body.sids.length > 30 || !body.sids.every(Number.isInteger)) {
    return NextResponse.json({ error: "date and sids are required." }, { status: 400 });
  }
  try {
    const deleted = await deleteEntries(body.sids, body.date!);
    return NextResponse.json({ deleted, loggedHours: await loggedHours(body.date!) });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: e instanceof BigTimeError ? 502 : 500 });
  }
}
