import { NextResponse } from "next/server";
import { deriveDays } from "@/lib/derive/derive";
import { addDays, todayLocal } from "@/lib/localtime";
import { lastEntryDate } from "@/lib/services/bigtime";
import { fetchGithubActivity } from "@/lib/services/github-activity";

// GET /api/days            -> range = day after last BigTime entry .. today
// GET /api/days?start=YYYY-MM-DD overrides the start (useful for testing)
export async function GET(req: Request) {
  const today = todayLocal();
  try {
    const startParam = new URL(req.url).searchParams.get("start");
    const last = startParam ? undefined : await lastEntryDate(today);
    const rangeStart = startParam ?? (last ? addDays(last, 1) : addDays(today, -7));
    if (rangeStart > today) return NextResponse.json({ rangeStart, rangeEnd: today, lastEntry: last, days: [], warnings: [] });
    const gh = await fetchGithubActivity(rangeStart, today);
    // Calendar (meetings, time off) arrives with the Microsoft adapter; until then (or when not connected) there are none.
    const days = deriveDays({
      rangeStart,
      rangeEnd: today,
      commits: gh.commits,
      anchorCommitAt: gh.anchorCommitAt,
      approvals: gh.approvals,
      tickets: gh.tickets,
    });
    return NextResponse.json({ rangeStart, rangeEnd: today, lastEntry: last, days, warnings: gh.warnings });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 502 });
  }
}
