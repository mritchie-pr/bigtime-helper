import { describe, expect, it } from "vitest";
import type { Item } from "./derive/derive";
import { effectiveMinutes } from "./trim";

const git = (id: string, minutes: number): Item => ({ id, source: "git", title: id, minutes, date: "2026-12-08", meta: {} });
const ticket = (id: string, minutes: number): Item => ({ id, source: "ticket", title: id, minutes, date: "2026-12-08", meta: {} });
const manual = (id: string, minutes: number): Item => ({ id, source: "meeting", title: id, minutes, date: "2026-12-08", meta: { manual: 1 } });
const run = (items: Item[], over: Partial<Parameters<typeof effectiveMinutes>[0]> = {}) =>
  effectiveMinutes({ items, capacity: 480, isAssigned: () => false, frozen: {}, edits: {}, ...over });

describe("effectiveMinutes", () => {
  it("leaves a full day alone when nothing else is added", () => {
    const r = run([git("hack", 405), git("b", 75)]);
    expect(r.minutes).toEqual({ hack: 405, b: 75 });
    expect(r.trimmedFrom).toEqual({});
  });

  it("trims all unassigned branches proportionally for a manual entry", () => {
    const r = run([git("hack", 405), git("b", 75), manual("m", 300)]);
    expect(r.minutes.m).toBe(300);
    expect(r.minutes.hack + r.minutes.b).toBe(180);
    expect(r.minutes.hack).toBe(150);
    expect(r.minutes.b).toBe(30);
    expect(r.trimmedFrom).toEqual({ hack: 405, b: 75 });
  });

  it("only trims what is still unassigned (assigned entries are locked)", () => {
    const items = [git("hack", 405), git("b", 75), manual("m", 300)];
    const r = run(items, { isAssigned: (id) => id === "b", frozen: { b: 75 } });
    expect(r.minutes.b).toBe(75);
    expect(r.minutes.hack).toBe(105); // 480 - 300 - 75
    expect(r.trimmedFrom).toEqual({ hack: 405 });
  });

  it("does not touch hand-edited entries", () => {
    const r = run([git("hack", 405), git("b", 75), manual("m", 300)], { edits: { hack: 360 } });
    expect(r.minutes.hack).toBe(360);
    expect(r.minutes.b).toBe(0); // 480 - 300 - 360 < 0, nothing left
  });

  it("never adds time", () => {
    const r = run([git("a", 60), manual("m", 60)]);
    expect(r.minutes.a).toBe(60);
  });

  it("restores the originals when the manual entry is gone", () => {
    const withM = run([git("hack", 405), git("b", 75), manual("m", 300)]);
    const without = run([git("hack", 405), git("b", 75)]);
    expect(withM.minutes.hack).toBeLessThan(without.minutes.hack);
    expect(without.minutes.hack).toBe(405);
  });

  it("keeps trimmed shares on the quarter hour", () => {
    const r = run([git("a", 200), git("b", 150), git("c", 130), manual("m", 105)]);
    for (const id of ["a", "b", "c"]) expect(r.minutes[id] % 15).toBe(0);
    expect(r.minutes.a + r.minutes.b + r.minutes.c).toBe(375);
  });

  it("trims unassigned ticket entries along with branches", () => {
    const r = run([git("b", 240), ticket("t", 240), manual("m", 240)]);
    expect(r.minutes.m).toBe(240);
    expect(r.minutes.b + r.minutes.t).toBe(240);
    expect(r.minutes.b).toBe(120);
    expect(r.minutes.t).toBe(120);
    expect(r.trimmedFrom).toEqual({ b: 240, t: 240 });
  });

  it("leaves an already-assigned ticket alone and trims the rest", () => {
    const items = [git("b", 240), ticket("t", 240), manual("m", 240)];
    const r = run(items, { isAssigned: (id) => id === "t", frozen: { t: 240 } });
    expect(r.minutes.t).toBe(240);
    expect(r.minutes.b).toBe(0); // 480 - 240 (manual) - 240 (assigned ticket)
  });
});
