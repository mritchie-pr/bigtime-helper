import type { Item } from "./derive/derive";
import { roundShares } from "./derive/time";

export type TrimInput = {
  items: Item[];
  /** Minutes in the day (normally 480). */
  capacity: number;
  isAssigned: (id: string) => boolean;
  /** Minutes locked in when an item was assigned. */
  frozen: Record<string, number>;
  /** Minutes the user typed in by hand (pins the item). */
  edits: Record<string, number>;
  step?: number;
};

export type TrimResult = {
  /** Effective minutes for every item. */
  minutes: Record<string, number>;
  /** Original minutes of items that were trimmed. */
  trimmedFrom: Record<string, number>;
};

/**
 * Makes room for fixed time (manual entries, meetings, PR reviews, time off, anything already
 * assigned, anything hand-edited) by trimming the remaining calculated branch and ticket entries
 * proportionally. Only trims, never adds time. Assigned and hand-edited entries are never touched.
 */
export function effectiveMinutes({ items, capacity, isAssigned, frozen, edits, step = 15 }: TrimInput): TrimResult {
  const minutes: Record<string, number> = {};
  const trimmable: Item[] = [];
  let used = 0;

  for (const item of items) {
    const assigned = isAssigned(item.id);
    if (assigned && frozen[item.id] !== undefined) {
      minutes[item.id] = frozen[item.id];
    } else if (edits[item.id] !== undefined) {
      minutes[item.id] = edits[item.id];
    } else if ((item.source === "git" || item.source === "ticket") && !assigned) {
      trimmable.push(item);
      continue;
    } else {
      minutes[item.id] = item.minutes;
    }
    used += minutes[item.id];
  }

  const trimmedFrom: Record<string, number> = {};
  const total = trimmable.reduce((s, i) => s + i.minutes, 0);
  const available = Math.max(0, capacity - used);

  if (total <= available || total === 0) {
    for (const i of trimmable) minutes[i.id] = i.minutes;
  } else {
    const scaled = trimmable.map((i) => (i.minutes * available) / total);
    const rounded = roundShares(scaled, step);
    trimmable.forEach((i, idx) => {
      minutes[i.id] = rounded[idx];
      if (rounded[idx] !== i.minutes) trimmedFrom[i.id] = i.minutes;
    });
  }
  return { minutes, trimmedFrom };
}
