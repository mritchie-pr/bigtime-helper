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
