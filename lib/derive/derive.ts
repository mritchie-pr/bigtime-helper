import {
  ceilTo,
  dateOf,
  dayNumber,
  floorTo,
  intersect,
  length,
  roundShares,
  subtract,
  takeBackward,
  takeForward,
  wall,
  weekday,
  type Interval,
} from "./time";

export type Config = {
  /** Work window in minutes after midnight. Default 09:00-17:00. */
  windowStart: number;
  windowEnd: number;
  /** BigTime granularity. */
  roundTo: number;
  /** Minutes given to the first commit when there is no earlier commit to measure from. */
  firstCommitAllowance: number;
  /** Fixed minutes per PR approval. */
  prMinutes: number;
  /** Weekend dates (YYYY-MM-DD) toggled on as working days. */
  includeWeekends: string[];
};

export const DEFAULT_CONFIG: Config = {
  windowStart: 9 * 60,
  windowEnd: 17 * 60,
  roundTo: 15,
  firstCommitAllowance: 30,
  prMinutes: 60,
  includeWeekends: [],
};

export type Commit = { id: string; repo: string; branch: string; at: string; ticket?: string; message?: string };
export type Meeting = { id: string; title: string; start: string; end: string };
export type Approval = { id: string; repo: string; number: number; title: string; at: string };
/** A ticket (issue) the user created. Like a commit, it claims the working time since the previous event. */
export type TicketCreated = { id: string; repo: string; number: number; title: string; at: string };
export type TimeOff = { id: string; title: string; date: string };

export type DeriveInput = {
  /** Inclusive local dates, YYYY-MM-DD. */
  rangeStart: string;
  rangeEnd: string;
  commits: Commit[];
  /** Wall-clock time ("YYYY-MM-DDTHH:mm") of the last commit before rangeStart, if known. */
  anchorCommitAt?: string;
  tickets?: TicketCreated[];
  meetings?: Meeting[];
  approvals?: Approval[];
  timeOff?: TimeOff[];
  config?: Partial<Config>;
};

export type Item = {
  id: string;
  source: "git" | "ticket" | "meeting" | "pr" | "timeoff";
  title: string;
  minutes: number;
  date: string;
  /** Ticket number for the BigTime note, when known. */
  ticket?: string;
  meta: Record<string, string | number | string[]>;
};

export type DayPlan = {
  date: string;
  /** Minutes in the work window (normally 480). */
  capacity: number;
  items: Item[];
  /** Sum of item minutes. */
  total: number;
  /** capacity - total, never negative. */
  short: number;
  warnings: string[];
};

type DayState = {
  date: string;
  dayNum: number;
  free: Interval[];
  items: Item[];
  warnings: string[];
  capacity: number;
};

export function deriveDays(input: DeriveInput): DayPlan[] {
  const cfg: Config = { ...DEFAULT_CONFIG, ...input.config };
  const step = cfg.roundTo;
  const weekendOn = new Set(cfg.includeWeekends);
  const first = dayNumber(input.rangeStart);
  const last = dayNumber(input.rangeEnd);
  const winLen = cfg.windowEnd - cfg.windowStart;

  // 1. Working days and their free time.
  const days = new Map<string, DayState>();
  for (let n = first; n <= last; n++) {
    const date = dateOf(n);
    const dow = weekday(n);
    if ((dow === 0 || dow === 6) && !weekendOn.has(date)) continue;
    days.set(date, {
      date,
      dayNum: n,
      free: [[n * 1440 + cfg.windowStart, n * 1440 + cfg.windowEnd]],
      items: [],
      warnings: [],
      capacity: winLen,
    });
  }
  const dayOf = (wallMin: number) => days.get(dateOf(Math.floor(wallMin / 1440)));

  // 2. Time off: the whole day is one item and nothing else is generated for it.
  const off = new Set<string>();
  for (const t of input.timeOff ?? []) {
    const d = days.get(t.date);
    if (!d || off.has(t.date)) continue;
    off.add(t.date);
    d.free = [];
    d.items.push({ id: t.id, source: "timeoff", title: t.title, minutes: winLen, date: t.date, meta: {} });
  }

  // 3. Meetings occupy their slots (snapped outward to the BigTime step, clipped to the window).
  const meetings = [...(input.meetings ?? [])].sort((a, b) => wall(a.start) - wall(b.start) || a.id.localeCompare(b.id));
  const taken = new Map<string, Interval[]>();
  for (const m of meetings) {
    const s = wall(m.start);
    const d = dayOf(s);
    if (!d || off.has(d.date)) continue;
    const lo = Math.max(floorTo(s, step), d.dayNum * 1440 + cfg.windowStart);
    const hi = Math.min(ceilTo(wall(m.end), step), d.dayNum * 1440 + cfg.windowEnd);
    if (hi <= lo) {
      d.warnings.push(`Meeting "${m.title}" is outside the work window and was ignored.`);
      continue;
    }
    let pieces: Interval[] = [[lo, hi]];
    for (const t of taken.get(d.date) ?? []) pieces = subtract(pieces, t);
    const minutes = length(pieces);
    if (minutes === 0) {
      d.warnings.push(`Meeting "${m.title}" fully overlaps another meeting and was ignored.`);
      continue;
    }
    taken.set(d.date, [...(taken.get(d.date) ?? []), ...pieces]);
    for (const p of pieces) d.free = subtract(d.free, p);
    d.items.push({ id: m.id, source: "meeting", title: m.title, minutes, date: d.date, meta: { start: m.start, end: m.end } });
  }

  // 4. PR approvals: a flat block each (one per PR per day), taken from the free time just before it.
  const approvals = [...(input.approvals ?? [])].sort((a, b) => wall(a.at) - wall(b.at) || a.id.localeCompare(b.id));
  const seenPr = new Set<string>();
  for (const a of approvals) {
    const at = wall(a.at);
    const d = dayOf(at);
    if (!d || off.has(d.date)) continue;
    const key = `${d.date}|${a.repo}#${a.number}`;
    if (seenPr.has(key)) continue;
    seenPr.add(key);
    const snapped = floorTo(at, step);
    let pieces = takeBackward(d.free, snapped, cfg.prMinutes);
    const got = length(pieces);
    if (got < cfg.prMinutes) pieces = pieces.concat(takeForward(d.free, snapped, cfg.prMinutes - got));
    for (const p of pieces) d.free = subtract(d.free, p);
    if (length(pieces) < cfg.prMinutes) {
      d.warnings.push(`Not enough free time for PR ${a.repo}#${a.number}; the day is over capacity.`);
    }
    d.items.push({
      id: a.id,
      source: "pr",
      title: `${a.repo}#${a.number} ${a.title}`,
      minutes: cfg.prMinutes,
      date: d.date,
      ticket: String(a.number),
      meta: { repo: a.repo, number: a.number },
    });
  }

  // 5. Commits and ticket creations form one chronological stream. Each event claims the free
  //    working time since the previous event (of either kind), for its own branch or ticket.
  const allFree = (): Interval[] =>
    [...days.values()].flatMap((d) => d.free).sort((x, y) => x[0] - y[0]);
  type Ev = { at: number; id: string; commit?: Commit; ticket?: TicketCreated };
  const events: Ev[] = [
    ...input.commits.map((c) => ({ at: wall(c.at), id: c.id, commit: c })),
    ...(input.tickets ?? []).map((t) => ({ at: wall(t.at), id: t.id, ticket: t })),
  ].sort((a, b) => a.at - b.at || a.id.localeCompare(b.id));
  const rangeStartMin = first * 1440;
  let prev: number | null = input.anchorCommitAt ? wall(input.anchorCommitAt) : null;
  const free = allFree();
  type Acc = {
    kind: "git" | "ticket";
    key: string;
    repo: string;
    branch: string;
    title: string;
    number?: number;
    raw: number;
    commits: string[];
    tickets: Set<string>;
  };
  const acc = new Map<string, Map<string, Acc>>(); // date -> key -> accumulator
  for (const ev of events) {
    const at = ev.at;
    let pieces: Interval[];
    if (prev === null) {
      pieces = takeBackward(free, at, cfg.firstCommitAllowance).filter(([s]) => s >= rangeStartMin);
    } else {
      pieces = intersect(free, [Math.max(prev, rangeStartMin), at]);
    }
    prev = Math.max(prev ?? at, at);
    for (const [s, e] of pieces) {
      const d = dayOf(s);
      if (!d) continue;
      const perDay = acc.get(d.date) ?? new Map<string, Acc>();
      acc.set(d.date, perDay);
      const c = ev.commit;
      const t = ev.ticket;
      const key = c ? `git|${c.repo}|${c.branch}` : `ticket|${t!.repo}#${t!.number}`;
      const a =
        perDay.get(key) ??
        (c
          ? { kind: "git" as const, key, repo: c.repo, branch: c.branch, title: c.branch, raw: 0, commits: [], tickets: new Set<string>() }
          : { kind: "ticket" as const, key, repo: t!.repo, branch: "", title: `Created ${t!.repo}#${t!.number} ${t!.title}`, number: t!.number, raw: 0, commits: [], tickets: new Set<string>() });
      a.raw += e - s;
      if (c) {
        if (!a.commits.includes(c.id)) a.commits.push(c.id);
        if (c.ticket) a.tickets.add(c.ticket);
      } else {
        a.tickets.add(String(t!.number));
      }
      perDay.set(key, a);
    }
  }
  for (const [date, perDay] of acc) {
    const d = days.get(date)!;
    const list = [...perDay.values()];
    const rounded = roundShares(list.map((x) => x.raw), step);
    list.forEach((x, i) => {
      if (rounded[i] <= 0) {
        d.warnings.push(`Less than ${step} minutes on ${x.kind === "git" ? `${x.repo} ${x.branch}` : x.title} was dropped.`);
        return;
      }
      const tickets = [...x.tickets];
      d.items.push({
        id: x.kind === "git" ? `git:${x.repo}:${x.branch}:${date}` : `ticket:${x.repo}#${x.number}:${date}`,
        source: x.kind,
        title: x.title,
        minutes: rounded[i],
        date,
        ticket: tickets[0],
        meta:
          x.kind === "git"
            ? { repo: x.repo, branch: x.branch, commits: x.commits, tickets }
            : { repo: x.repo, number: x.number ?? 0, tickets },
      });
    });
  }

  // 6. Totals.
  return [...days.values()].map((d) => {
    const total = d.items.reduce((s, i) => s + i.minutes, 0);
    if (total > d.capacity) d.warnings.push(`Day totals ${total / 60}h, over ${d.capacity / 60}h.`);
    return { date: d.date, capacity: d.capacity, items: d.items, total, short: Math.max(0, d.capacity - total), warnings: d.warnings };
  });
}
