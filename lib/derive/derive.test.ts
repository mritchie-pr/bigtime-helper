import { describe, expect, it } from "vitest";
import { deriveDays, type DeriveInput } from "./derive";
import { dayNumber, roundShares, weekday } from "./time";
import { extractTicket } from "./ticket";

// 2026-12-07 is a Monday.
const base = (over: Partial<DeriveInput>): DeriveInput => ({
  rangeStart: "2026-12-07",
  rangeEnd: "2026-12-09",
  commits: [],
  ...over,
});
const day = (plans: ReturnType<typeof deriveDays>, date: string) => plans.find((d) => d.date === date)!;
const mins = (plans: ReturnType<typeof deriveDays>, date: string, source: string) =>
  day(plans, date).items.filter((i) => i.source === source).map((i) => i.minutes);

describe("helpers", () => {
  it("knows weekdays", () => {
    expect(weekday(dayNumber("2026-12-07"))).toBe(1);
    expect(weekday(dayNumber("2026-12-12"))).toBe(6);
  });
  it("rounds shares so the total stays a multiple of the step", () => {
    const r = roundShares([100, 100, 100, 100, 100], 15); // 500 -> 495
    expect(r.reduce((a, b) => a + b, 0)).toBe(495);
    expect(r.every((x) => x % 15 === 0)).toBe(true);
  });
  it("extracts ticket numbers", () => {
    expect(extractTicket("23192-mach1-user-bulk-upload-route")).toBe("23192");
    expect(extractTicket("feature/23192-x")).toBe("23192");
    expect(extractTicket("hackday-server-sent-events", "org/repo#22529 Add thing")).toBe("22529");
    expect(extractTicket("hackday-server-sent-events")).toBeUndefined();
  });
});

describe("commit-driven work", () => {
  it("spreads a multi-day gap across 9-17 days (1h / 8h / 2h)", () => {
    const plans = deriveDays(
      base({
        anchorCommitAt: "2026-12-07T16:00", // branch A's commit
        commits: [{ id: "b1", repo: "r", branch: "branch-B", at: "2026-12-09T11:00" }],
      }),
    );
    expect(mins(plans, "2026-12-07", "git")).toEqual([60]);
    expect(mins(plans, "2026-12-08", "git")).toEqual([480]);
    expect(mins(plans, "2026-12-09", "git")).toEqual([120]);
    expect(day(plans, "2026-12-08").short).toBe(0);
    expect(day(plans, "2026-12-09").short).toBe(360);
  });

  it("subtracts meetings from the day's capacity", () => {
    const plans = deriveDays(
      base({
        anchorCommitAt: "2026-12-07T16:00",
        commits: [{ id: "b1", repo: "r", branch: "B", at: "2026-12-09T11:00" }],
        meetings: [{ id: "m1", title: "Standup", start: "2026-12-08T10:00", end: "2026-12-08T11:00" }],
      }),
    );
    expect(mins(plans, "2026-12-08", "git")).toEqual([420]);
    expect(mins(plans, "2026-12-08", "meeting")).toEqual([60]);
    expect(day(plans, "2026-12-08").total).toBe(480);
  });

  it("splits one day among branches in commit order", () => {
    const plans = deriveDays(
      base({
        rangeEnd: "2026-12-07",
        anchorCommitAt: "2026-12-07T09:00",
        commits: [
          { id: "1", repo: "r", branch: "B", at: "2026-12-07T12:00" },
          { id: "2", repo: "r", branch: "C", at: "2026-12-07T15:00" },
        ],
      }),
    );
    const git = day(plans, "2026-12-07").items.filter((i) => i.source === "git");
    expect(git.map((i) => [i.title, i.minutes])).toEqual([["B", 180], ["C", 180]]);
    expect(day(plans, "2026-12-07").short).toBe(120);
  });

  it("gives the first commit a fixed allowance when there is no anchor", () => {
    const plans = deriveDays(
      base({ rangeEnd: "2026-12-07", commits: [{ id: "1", repo: "r", branch: "B", at: "2026-12-07T13:00" }] }),
    );
    expect(mins(plans, "2026-12-07", "git")).toEqual([30]);
  });

  it("starts claiming at the range start when the anchor is earlier", () => {
    const plans = deriveDays(
      base({
        rangeStart: "2026-12-08",
        anchorCommitAt: "2026-12-04T16:00",
        commits: [{ id: "1", repo: "r", branch: "B", at: "2026-12-08T12:00" }],
      }),
    );
    expect(mins(plans, "2026-12-08", "git")).toEqual([180]);
  });

  it("keeps rounded items adding up to a multiple of 15", () => {
    const plans = deriveDays(
      base({
        rangeEnd: "2026-12-07",
        anchorCommitAt: "2026-12-07T09:00",
        commits: [
          { id: "1", repo: "r", branch: "B", at: "2026-12-07T10:07" },
          { id: "2", repo: "r", branch: "C", at: "2026-12-07T11:19" },
        ],
      }),
    );
    const git = day(plans, "2026-12-07").items.filter((i) => i.source === "git");
    expect(git.every((i) => i.minutes % 15 === 0)).toBe(true);
    expect(day(plans, "2026-12-07").total).toBe(135); // 139 raw minutes rounds to 135
  });

  it("skips weekends unless toggled on", () => {
    const input = base({
      rangeStart: "2026-12-11",
      rangeEnd: "2026-12-14",
      anchorCommitAt: "2026-12-11T16:00",
      commits: [{ id: "1", repo: "r", branch: "B", at: "2026-12-14T11:00" }],
    });
    const plans = deriveDays(input);
    expect(plans.map((d) => d.date)).toEqual(["2026-12-11", "2026-12-14"]);
    expect(mins(plans, "2026-12-11", "git")).toEqual([60]);
    expect(mins(plans, "2026-12-14", "git")).toEqual([120]);
    const withSat = deriveDays({ ...input, config: { includeWeekends: ["2026-12-12"] } });
    expect(mins(withSat, "2026-12-12", "git")).toEqual([480]);
  });
});

describe("fixed items", () => {
  it("counts each PR approval as one hour, even around a meeting", () => {
    const plans = deriveDays(
      base({
        rangeEnd: "2026-12-07",
        anchorCommitAt: "2026-12-04T16:00",
        commits: [{ id: "1", repo: "r", branch: "B", at: "2026-12-07T17:00" }],
        approvals: [
          { id: "a1", repo: "r", number: 1, title: "x", at: "2026-12-07T10:00" },
          { id: "a2", repo: "r", number: 2, title: "y", at: "2026-12-07T12:00" },
        ],
        meetings: [{ id: "m", title: "Sync", start: "2026-12-07T10:00", end: "2026-12-07T11:00" }],
      }),
    );
    expect(mins(plans, "2026-12-07", "pr")).toEqual([60, 60]);
    expect(mins(plans, "2026-12-07", "meeting")).toEqual([60]);
    expect(mins(plans, "2026-12-07", "git")).toEqual([300]);
    expect(day(plans, "2026-12-07").total).toBe(480);
  });

  it("counts the same PR approved twice in a day once", () => {
    const plans = deriveDays(
      base({
        rangeEnd: "2026-12-07",
        approvals: [
          { id: "a1", repo: "r", number: 1, title: "x", at: "2026-12-07T10:00" },
          { id: "a2", repo: "r", number: 1, title: "x", at: "2026-12-07T15:00" },
        ],
      }),
    );
    expect(mins(plans, "2026-12-07", "pr")).toEqual([60]);
  });

  it("makes a time-off day one 8h item and generates no other work", () => {
    const plans = deriveDays(
      base({
        anchorCommitAt: "2026-12-07T16:00",
        commits: [{ id: "1", repo: "r", branch: "B", at: "2026-12-09T11:00" }],
        timeOff: [{ id: "t", title: "Vacation", date: "2026-12-08" }],
      }),
    );
    expect(day(plans, "2026-12-08").items.map((i) => [i.source, i.minutes])).toEqual([["timeoff", 480]]);
    expect(mins(plans, "2026-12-07", "git")).toEqual([60]);
    expect(mins(plans, "2026-12-09", "git")).toEqual([120]);
  });

  it("ignores meetings outside the work window and overlapping duplicates", () => {
    const plans = deriveDays(
      base({
        rangeEnd: "2026-12-07",
        meetings: [
          { id: "m1", title: "Early", start: "2026-12-07T07:00", end: "2026-12-07T08:00" },
          { id: "m2", title: "A", start: "2026-12-07T10:00", end: "2026-12-07T11:00" },
          { id: "m3", title: "B", start: "2026-12-07T10:00", end: "2026-12-07T11:00" },
        ],
      }),
    );
    expect(mins(plans, "2026-12-07", "meeting")).toEqual([60]);
    expect(day(plans, "2026-12-07").warnings.length).toBe(2);
  });
});

describe("ticket creation", () => {
  it("gives a ticket the time since the previous push (2:30 push, 5:00 ticket = 2.5h)", () => {
    const plans = deriveDays(
      base({
        rangeEnd: "2026-12-07",
        anchorCommitAt: "2026-12-07T14:30",
        commits: [],
        tickets: [{ id: "t1", repo: "o/requests", number: 23300, title: "New thing", at: "2026-12-07T17:00" }],
      }),
    );
    const items = day(plans, "2026-12-07").items;
    expect(items.map((i) => [i.source, i.minutes, i.ticket])).toEqual([["ticket", 150, "23300"]]);
  });

  it("measures from a push earlier the same day", () => {
    const plans = deriveDays(
      base({
        rangeEnd: "2026-12-07",
        anchorCommitAt: "2026-12-07T10:00",
        commits: [{ id: "c1", repo: "r", branch: "B", at: "2026-12-07T12:30" }],
        tickets: [{ id: "t1", repo: "o/requests", number: 23300, title: "New thing", at: "2026-12-07T15:00" }],
      }),
    );
    const items = day(plans, "2026-12-07").items;
    expect(items.map((i) => [i.source, i.minutes])).toEqual([["git", 150], ["ticket", 150]]);
  });

  it("makes the next commit measure from the ticket, not the earlier push", () => {
    const plans = deriveDays(
      base({
        rangeEnd: "2026-12-07",
        anchorCommitAt: "2026-12-07T09:00",
        commits: [{ id: "c1", repo: "r", branch: "B", at: "2026-12-07T16:00" }],
        tickets: [{ id: "t1", repo: "o/requests", number: 1, title: "x", at: "2026-12-07T13:00" }],
      }),
    );
    expect(day(plans, "2026-12-07").items.map((i) => [i.source, i.minutes])).toEqual([["ticket", 240], ["git", 180]]);
  });

  it("spreads a ticket across days like a commit", () => {
    const plans = deriveDays(
      base({
        anchorCommitAt: "2026-12-07T16:00",
        tickets: [{ id: "t1", repo: "o/requests", number: 5, title: "x", at: "2026-12-09T11:00" }],
      }),
    );
    expect(mins(plans, "2026-12-07", "ticket")).toEqual([60]);
    expect(mins(plans, "2026-12-08", "ticket")).toEqual([480]);
    expect(mins(plans, "2026-12-09", "ticket")).toEqual([120]);
  });
});
