import type { Item } from "@/lib/derive/derive";

export type Assignment = { projectId: number; projectName: string; taskId: number; taskName: string };

export type EntryDraft = {
  date: string;
  projectId: number;
  taskId: number;
  projectName: string;
  taskName: string;
  minutes: number;
  hours: number;
  notes: string;
  itemIds: string[];
};

/** Notes: one "Ticket #n" line per de-duplicated ticket, in order; items without a ticket contribute their title. */
function noteTokens(item: Item): string[] {
  const tickets = Array.isArray(item.meta.tickets) ? (item.meta.tickets as string[]) : item.ticket ? [item.ticket] : [];
  return tickets.length ? tickets.map((t) => `Ticket #${t}`) : [item.title];
}

/**
 * One entry per day per task: hours are the sum of the merged items, with a single note.
 * `minutesOf` supplies the effective (possibly user-edited) minutes for an item.
 */
export function buildEntries(
  items: Item[],
  assignments: Record<string, Assignment | undefined>,
  minutesOf: (item: Item) => number = (i) => i.minutes,
): EntryDraft[] {
  const groups = new Map<string, EntryDraft & { tokens: string[] }>();
  for (const item of items) {
    const a = assignments[item.id];
    if (!a) continue;
    const key = `${item.date}|${a.taskId}`;
    const g = groups.get(key) ?? { ...a, date: item.date, minutes: 0, hours: 0, notes: "", itemIds: [], tokens: [] };
    g.minutes += minutesOf(item);
    g.itemIds.push(item.id);
    for (const t of noteTokens(item)) if (!g.tokens.includes(t)) g.tokens.push(t);
    groups.set(key, g);
  }
  return [...groups.values()]
    .map(({ tokens, ...g }) => ({ ...g, hours: g.minutes / 60, notes: tokens.join("\n").slice(0, 1000) }))
    .sort((a, b) => a.date.localeCompare(b.date) || a.projectName.localeCompare(b.projectName));
}
