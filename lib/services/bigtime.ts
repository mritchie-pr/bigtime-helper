import { run } from "@/lib/exec";
import type { ServiceStatus } from "@/lib/status";

const BASE = "https://iq.bigtime.net/BigtimeData/api/v2";
const SERVICE = () => process.env.BIGTIME_KEYCHAIN_SERVICE || "bigtime-helper";

export type BigTimeSession = { token: string; firm: string; staffsid: number; createdAt: number };

// Session token is kept in memory only (never written to disk or logs).
const g = globalThis as unknown as { __btSession?: BigTimeSession };

const SESSION_MAX_AGE_MS = 6 * 24 * 60 * 60 * 1000; // sessions last 7 days; refresh a day early

async function readKeychain(): Promise<{ user: string; password: string } | null> {
  const meta = await run("security", ["find-generic-password", "-s", SERVICE()]);
  if (!meta.ok) return null;
  const acct = /"acct"<blob>="(.*)"/.exec(meta.stdout)?.[1];
  const pw = await run("security", ["find-generic-password", "-s", SERVICE(), "-w"]);
  if (!acct || !pw.ok || !pw.stdout) return null;
  return { user: acct, password: pw.stdout };
}

export async function getSession(force = false): Promise<BigTimeSession> {
  const cur = g.__btSession;
  if (!force && cur && Date.now() - cur.createdAt < SESSION_MAX_AGE_MS) return cur;
  const cred = await readKeychain();
  if (!cred) throw new BigTimeError("not-configured", "No BigTime login found in the Keychain.");
  let res: Response;
  try {
    res = await fetch(`${BASE}/session`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ UserId: cred.user, Pwd: cred.password }),
      signal: AbortSignal.timeout(20000),
    });
  } catch {
    throw new BigTimeError("network", "Could not reach BigTime.");
  }
  if (res.status === 400 || res.status === 401 || res.status === 403) {
    throw new BigTimeError("rejected", "BigTime rejected the stored login.");
  }
  if (!res.ok) throw new BigTimeError("error", `BigTime login failed (HTTP ${res.status}).`);
  const j = (await res.json()) as { token: string; firm: string; staffsid: number };
  g.__btSession = { token: j.token, firm: j.firm, staffsid: j.staffsid, createdAt: Date.now() };
  return g.__btSession;
}

export class BigTimeError extends Error {
  constructor(
    public reason: NonNullable<ServiceStatus["reason"]>,
    message: string,
  ) {
    super(message);
  }
}

export async function checkBigTime(): Promise<ServiceStatus> {
  const base = { id: "bigtime", label: "BigTime" } as const;
  try {
    await getSession(true);
    return { ...base, ok: true, message: "Logged in." };
  } catch (e) {
    if (e instanceof BigTimeError) {
      return {
        ...base,
        ok: false,
        reason: e.reason,
        message: e.message,
        fix:
          e.reason === "not-configured" || e.reason === "rejected"
            ? `security add-generic-password -a "<your BigTime login>" -s ${SERVICE()} -w`
            : undefined,
      };
    }
    return { ...base, ok: false, reason: "error", message: "Unexpected error checking BigTime." };
  }
}

// ---- Read helpers (all GET; a 401 triggers one re-login) ----

// BigTime allows 30 calls/minute per session token. Stay under it by waiting when needed,
// so multi-day posts slow down instead of failing with HTTP 503.
const MAX_CALLS_PER_MINUTE = 24;
const callTimes: number[] = [];
async function throttle(): Promise<void> {
  for (;;) {
    const now = Date.now();
    while (callTimes.length && now - callTimes[0] > 60_000) callTimes.shift();
    if (callTimes.length < MAX_CALLS_PER_MINUTE) {
      callTimes.push(now);
      return;
    }
    await new Promise((r) => setTimeout(r, 60_000 - (now - callTimes[0]) + 50));
  }
}

async function btFetch<T>(method: "GET" | "POST" | "DELETE", path: string, body?: unknown): Promise<T> {
  for (let attempt = 0; attempt < 2; attempt++) {
    await throttle();
    const sess = await getSession(attempt > 0);
    const res = await fetch(`${BASE}${path}`, {
      method,
      headers: {
        "X-Auth-Token": sess.token,
        "X-Auth-Realm": sess.firm,
        Accept: "application/json",
        ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      cache: "no-store",
      signal: AbortSignal.timeout(30000),
    });
    if (res.status === 401 && attempt === 0) continue;
    if (res.status === 503) throw new BigTimeError("error", "BigTime rate limit reached (30 calls/minute); wait a minute.");
    if (res.status === 400) throw new BigTimeError("error", `BigTime rejected the request (HTTP 400): ${(await res.text()).slice(0, 200)}`);
    if (res.status === 405) throw new BigTimeError("error", "BigTime says you do not have permission for that project or entry (HTTP 405).");
    if (!res.ok) throw new BigTimeError("error", `BigTime request failed (HTTP ${res.status}).`);
    const text = await res.text();
    return (text ? JSON.parse(text) : null) as T;
  }
  throw new BigTimeError("error", "BigTime request failed.");
}

const btGet = <T,>(path: string) => btFetch<T>("GET", path);

const cache = new Map<string, { at: number; value: unknown }>();
async function cached<T>(key: string, ttlMs: number, fn: () => Promise<T>): Promise<T> {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < ttlMs) return hit.value as T;
  const value = await fn();
  cache.set(key, { at: Date.now(), value });
  return value;
}

export type BtProject = { id: number; name: string; group?: string };
export type BtTask = { id: number; name: string };

export function listProjects(): Promise<BtProject[]> {
  return cached("projects", 10 * 60_000, async () => {
    const rows = await btGet<{ Id: number | string; Name: string; Group?: string; IsInactive?: boolean }[]>("/picklist/projects");
    // The picklist returns ids as strings; the rest of the app uses numbers.
    return rows.filter((r) => !r.IsInactive).map((r) => ({ id: Number(r.Id), name: r.Name, group: r.Group }));
  });
}

export function listTasks(projectSid: number): Promise<BtTask[]> {
  return cached(`tasks:${projectSid}`, 10 * 60_000, async () => {
    const rows = await btGet<{ TaskSid: number; TaskNm: string }[]>(`/task/listByProject/${projectSid}`);
    return rows.map((r) => ({ id: r.TaskSid, name: r.TaskNm }));
  });
}

/** Most recent date (YYYY-MM-DD) with logged hours, scanning back in 30-day windows. */
export async function lastEntryDate(today: string): Promise<string | undefined> {
  const sess = await getSession();
  let end = today;
  for (let i = 0; i < 6; i++) {
    const d = new Date(`${end}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() - 30);
    const start = d.toISOString().slice(0, 10);
    const rows = await btGet<{ dt: string; totalHours: number }[]>(
      `/time/TotalByDay/${sess.staffsid}?StartDt=${start}&EndDt=${end}`,
    );
    const dates = rows.filter((r) => r.totalHours > 0).map((r) => r.dt.slice(0, 10)).sort();
    if (dates.length) return dates[dates.length - 1];
    d.setUTCDate(d.getUTCDate() - 1);
    end = d.toISOString().slice(0, 10);
  }
  return undefined;
}

// ---- Writes: unsubmitted time entries only ----

export type NewEntry = { date: string; projectId: number; taskId: number; hours: number; notes: string };

/** Hours already logged for a single date (0 when none). */
export async function loggedHours(date: string): Promise<number> {
  const sess = await getSession();
  const rows = await btGet<{ totalHours: number }[]>(`/time/TotalByDay/${sess.staffsid}?StartDt=${date}&EndDt=${date}`);
  return rows.reduce((s, r) => s + (r.totalHours ?? 0), 0);
}

export async function buildPayloads(entries: NewEntry[]) {
  const sess = await getSession();
  return entries.map((e) => ({
    staffsid: sess.staffsid,
    projectsid: e.projectId,
    taskSid: e.taskId,
    dt: e.date,
    hours_in: e.hours,
    notes: e.notes,
  }));
}

/** Creates unsubmitted entries one at a time; rolls back the ones it created if any fails. */
export async function createEntries(entries: NewEntry[]): Promise<{ sids: number[] }> {
  const payloads = await buildPayloads(entries);
  const sids: number[] = [];
  try {
    for (const body of payloads) {
      const created = await btFetch<Record<string, unknown>>("POST", "/time?MarkSubmitted=false", body); // never submit: submitted entries are locked
      const sid = Number(created?.SID ?? created?.Sid ?? created?.sid);
      if (!Number.isFinite(sid) || sid === 0) throw new BigTimeError("error", "BigTime did not return an entry id.");
      sids.push(sid);
    }
  } catch (e) {
    for (const sid of sids) {
      try {
        await btFetch("DELETE", `/time/${sid}`);
      } catch {
        // best effort; the caller is told which ids may remain
      }
    }
    throw e instanceof BigTimeError
      ? new BigTimeError("error", `${e.message} Entries created so far were rolled back (${sids.length}).`)
      : e;
  }
  return { sids };
}

/** Deletes entries this app created, after checking they are mine, unsubmitted, and on the given date. */
export async function deleteEntries(sids: number[], date: string): Promise<number> {
  const sess = await getSession();
  let deleted = 0;
  for (const sid of sids) {
    if (!(sid < 0)) throw new BigTimeError("error", `Entry ${sid} is already submitted and cannot be removed here.`);
    const entry = await btFetch<Record<string, unknown>>("GET", `/time/${sid}`);
    const dt = String(entry?.Dt ?? entry?.dt ?? "").slice(0, 10);
    const owner = Number(entry?.StaffSID ?? entry?.StaffSid ?? entry?.staffsid);
    if (dt !== date || owner !== sess.staffsid) {
      throw new BigTimeError("error", `Entry ${sid} does not match this day and user; nothing further was deleted.`);
    }
    await btFetch("DELETE", `/time/${sid}`);
    deleted++;
  }
  return deleted;
}
