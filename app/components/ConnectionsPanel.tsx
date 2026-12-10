"use client";

import { useCallback, useEffect, useState } from "react";
import type { ServiceId, ServiceStatus } from "@/lib/status";

const LABELS: Record<ServiceId, string> = {
  github: "GitHub",
  microsoft: "Microsoft (Outlook)",
  bigtime: "BigTime",
};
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

  const allGreen = ORDER.every((id) => rows[id].status?.ok);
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
                <strong>{LABELS[id]}</strong>
                <span className="msg">{loading ? "Checking…" : status?.message}</span>
                {!loading && status?.fix && <code className="fix">{status.fix}</code>}
              </div>
              <button disabled={loading} onClick={() => check([id])}>
                Retry
              </button>
            </li>
          );
        })}
      </ul>
      {!allGreen && <p className="lock">Day cards stay locked until all three connections are green.</p>}
    </section>
  );
}
