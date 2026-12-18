"use client";

import { useCallback, useEffect, useState } from "react";
import type { ServiceId, ServiceStatus } from "@/lib/status";

const LABELS: Record<ServiceId, string> = {
  github: "GitHub",
  microsoft: "Microsoft (Outlook)",
  bigtime: "BigTime",
};
const REQUIRED: ServiceId[] = ["bigtime"];
const ORDER: ServiceId[] = ["github", "microsoft", "bigtime"];

type Row = { status?: ServiceStatus; loading: boolean };

export default function ConnectionsPanel({ onReady }: { onReady?: (ready: boolean) => void }) {
  const [rows, setRows] = useState<Record<ServiceId, Row>>({
    github: { loading: true },
    microsoft: { loading: true },
    bigtime: { loading: true },
  });

  const load = useCallback(async (ids: ServiceId[]) => {
    await Promise.all(
      ids.map(async (id) => {
        try {
          const res = await fetch(`/api/status?only=${id}`, { cache: "no-store" });
          const j = (await res.json()) as { services: ServiceStatus[] };
          setRows((r) => ({ ...r, [id]: { status: j.services[0], loading: false } }));
        } catch {
          setRows((r) => ({
            ...r,
            [id]: {
              loading: false,
              status: { id, label: LABELS[id], ok: false, reason: "network", message: "Could not reach the local server." },
            },
          }));
        }
      }),
    );
  }, []);

  // Used by the Retry buttons; the initial state is already "loading".
  const check = useCallback(
    (ids: ServiceId[]) => {
      setRows((r) => {
        const next = { ...r };
        for (const id of ids) next[id] = { ...next[id], loading: true };
        return next;
      });
      return load(ids);
    },
    [load],
  );

  useEffect(() => {
    void load(ORDER);
  }, [load]);

  // Microsoft sign-in happens in the user's own browser tab; poll until it finishes.
  const signIn = useCallback(async () => {
    await fetch("/api/auth/microsoft/signin", { method: "POST" });
    const deadline = Date.now() + 5 * 60_000;
    while (Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 2000));
      const res = await fetch("/api/status?only=microsoft", { cache: "no-store" });
      const st = ((await res.json()) as { services: ServiceStatus[] }).services[0];
      setRows((r) => ({ ...r, microsoft: { status: st, loading: false } }));
      const waiting = !st.ok && /waiting/i.test(st.message);
      if (!waiting) return;
    }
  }, []);

  const signOut = useCallback(async () => {
    await fetch("/api/auth/microsoft/signout", { method: "POST" });
    await check(["microsoft"]);
  }, [check]);

  const allGreen = REQUIRED.every((id) => rows[id].status?.ok);
  useEffect(() => {
    onReady?.(allGreen);
  }, [allGreen, onReady]);

  return (
    <section className="panel" aria-label="Connections">
      <header className="panelHead">
        <h2>Connections</h2>
        <button onClick={() => check(ORDER)}>Retry all</button>
      </header>
      <ul className="rows">
        {ORDER.map((id) => {
          const { status, loading } = rows[id];
          const state = loading ? "checking" : status?.ok ? "ok" : "fail";
          return (
            <li key={id} className="row">
              <span className={`dot ${state}`} aria-hidden />
              <div className="rowBody">
                <strong>{LABELS[id]}</strong>{!REQUIRED.includes(id) && <span className="msg"> (optional)</span>}
                <span className="msg">{loading ? "Checking…" : status?.message}</span>
                {!loading && status?.fix && <code className="fix">{status.fix}</code>}
              </div>
              <div className="rowActions">
                {!loading && status?.action === "sign-in" && (
                  <button className="primary" onClick={() => void signIn()}>
                    Sign in
                  </button>
                )}
                {!loading && id === "microsoft" && status?.ok && <button onClick={() => void signOut()}>Sign out</button>}
                <button disabled={loading} onClick={() => check([id])}>
                  Retry
                </button>
              </div>
            </li>
          );
        })}
      </ul>
      {!allGreen && <p className="lock">Day cards stay locked until BigTime is connected. GitHub and Microsoft are optional.</p>}
    </section>
  );
}
