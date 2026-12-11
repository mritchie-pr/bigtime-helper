import { addDays } from "./localtime";

/**
 * True when an item id (or other saved-state key) refers to a day safely before the range start.
 * Matches the first YYYY-MM-DD inside the id, with one day of slack for timezone edges; ids that
 * contain no date are never stale.
 */
export function isStaleId(id: string, rangeStart: string): boolean {
  const m = /\d{4}-\d{2}-\d{2}/.exec(id);
  return Boolean(m) && m![0] < addDays(rangeStart, -1);
}
