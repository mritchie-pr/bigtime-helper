import { describe, expect, it } from "vitest";
import type { Item } from "./derive/derive";
import { buildEntries, type Assignment } from "./submit";

const t: Assignment = { projectId: 1, projectName: "RDM - MACH-1", taskId: 10, taskName: "development work" };
const mk = (id: string, minutes: number, extra: Partial<Item> = {}): Item => ({
  id, source: "git", title: id, minutes, date: "2026-12-07", meta: {}, ...extra,
});

describe("buildEntries", () => {
  it("merges items on one task into a single entry with one note", () => {
    const items = [
      mk("a", 120, { ticket: "21052", meta: { tickets: ["21052"] } }),
      mk("b", 180, { ticket: "21269", meta: { tickets: ["21269"] } }),
      mk("c", 60, { ticket: "21052", meta: { tickets: ["21052"] } }),
    ];
    const out = buildEntries(items, { a: t, b: t, c: t });
    expect(out).toHaveLength(1);
    expect(out[0].hours).toBe(6);
    expect(out[0].notes).toBe("Ticket #21052\nTicket #21269");
  });
  it("uses the title when an item has no ticket, and skips unassigned items", () => {
    const items = [mk("m", 60, { source: "meeting", title: "Standup" }), mk("x", 60)];
    const out = buildEntries(items, { m: t });
    expect(out).toHaveLength(1);
    expect(out[0].notes).toBe("Standup");
  });
  it("keeps different days and tasks separate and honours edited minutes", () => {
    const t2 = { ...t, taskId: 11 };
    const items = [mk("a", 60), mk("b", 60, { date: "2026-12-08" }), mk("c", 60)];
    const out = buildEntries(items, { a: t, b: t, c: t2 }, (i) => (i.id === "a" ? 90 : i.minutes));
    expect(out.map((e) => [e.date, e.taskId, e.minutes])).toEqual([
      ["2026-12-07", 10, 90],
      ["2026-12-07", 11, 60],
      ["2026-12-08", 10, 60],
    ]);
  });

  it("writes ticket-authoring entries as 'Ticket #n' lines, like branch entries", () => {
    const tickets = [
      mk("t1", 150, { source: "ticket", title: "Created org/requests#23300 New thing", ticket: "23300", meta: { repo: "org/requests", number: 23300, tickets: ["23300"] } }),
      mk("t2", 60, { source: "ticket", title: "Created org/requests#23301 Another", ticket: "23301", meta: { repo: "org/requests", number: 23301, tickets: ["23301"] } }),
    ];
    const out = buildEntries(tickets, { t1: t, t2: t });
    expect(out).toHaveLength(1);
    expect(out[0].hours).toBe(3.5);
    expect(out[0].notes).toBe("Ticket #23300\nTicket #23301");
  });
});
