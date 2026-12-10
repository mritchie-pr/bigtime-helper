// Wall-clock helpers. All times are "local wall-clock minutes": dayNumber * 1440 + minuteOfDay.
// Adapters convert real timestamps to the user's local wall time first, so this module is
// timezone-free and fully deterministic.

export type Interval = [start: number, end: number];

export function dayNumber(date: string): number {
  const [y, m, d] = date.split("-").map(Number);
  return Math.round(Date.UTC(y, m - 1, d) / 86_400_000);
}

export function dateOf(dayNum: number): string {
  return new Date(dayNum * 86_400_000).toISOString().slice(0, 10);
}

/** 0 = Sunday ... 6 = Saturday. */
export function weekday(dayNum: number): number {
  return (((dayNum + 4) % 7) + 7) % 7;
}

/** Parses "YYYY-MM-DDTHH:mm" (seconds ignored) to wall minutes. */
export function wall(ts: string): number {
  const [date, time = "00:00"] = ts.split("T");
  const [h, m] = time.split(":").map(Number);
  return dayNumber(date) * 1440 + h * 60 + m;
}

export const floorTo = (n: number, step: number) => Math.floor(n / step) * step;
export const ceilTo = (n: number, step: number) => Math.ceil(n / step) * step;

export const length = (iv: Interval[]) => iv.reduce((s, [a, b]) => s + (b - a), 0);

/** Removes `cut` from every interval in `from`; returns a new sorted list. */
export function subtract(from: Interval[], cut: Interval): Interval[] {
  const [c0, c1] = cut;
  const out: Interval[] = [];
  for (const [a, b] of from) {
    if (c1 <= a || c0 >= b) {
      out.push([a, b]);
      continue;
    }
    if (c0 > a) out.push([a, c0]);
    if (c1 < b) out.push([c1, b]);
  }
  return out;
}

export function intersect(a: Interval[], [c0, c1]: Interval): Interval[] {
  const out: Interval[] = [];
  for (const [s, e] of a) {
    const lo = Math.max(s, c0);
    const hi = Math.min(e, c1);
    if (hi > lo) out.push([lo, hi]);
  }
  return out;
}

/**
 * Takes `minutes` of free time going backward from `at` (not mutating `free`).
 * Returns the pieces taken (latest first); may return less if not enough time exists before `at`.
 */
export function takeBackward(free: Interval[], at: number, minutes: number): Interval[] {
  const out: Interval[] = [];
  let left = minutes;
  for (let i = free.length - 1; i >= 0 && left > 0; i--) {
    const [s, e] = free[i];
    const hi = Math.min(e, at);
    if (hi <= s) continue;
    const take = Math.min(left, hi - s);
    out.push([hi - take, hi]);
    left -= take;
  }
  return out;
}

/** Takes `minutes` of free time going forward from `at`. */
export function takeForward(free: Interval[], at: number, minutes: number): Interval[] {
  const out: Interval[] = [];
  let left = minutes;
  for (const [s, e] of free) {
    const lo = Math.max(s, at);
    if (e <= lo) continue;
    const take = Math.min(left, e - lo);
    out.push([lo, lo + take]);
    left -= take;
    if (left <= 0) break;
  }
  return out;
}

/**
 * Rounds each share to a multiple of `step` so that the total equals the rounded sum
 * (largest-remainder method). Keeps a day's rounded items adding up.
 */
export function roundShares(raws: number[], step: number): number[] {
  const total = raws.reduce((s, r) => s + r, 0);
  const target = Math.round(total / step) * step;
  const floors = raws.map((r) => floorTo(r, step));
  let left = (target - floors.reduce((s, r) => s + r, 0)) / step;
  const order = raws
    .map((r, i) => ({ i, rem: r - floors[i] }))
    .sort((a, b) => b.rem - a.rem || a.i - b.i);
  const out = [...floors];
  for (const { i } of order) {
    if (left <= 0) break;
    out[i] += step;
    left--;
  }
  return out;
}
