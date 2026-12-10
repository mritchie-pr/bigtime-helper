"use client";

import { useState } from "react";
import ConnectionsPanel from "./components/ConnectionsPanel";

export default function Home() {
  const [ready, setReady] = useState(false);
  return (
    <main className="container">
      <h1>BigTime Timesheet Helper</h1>
      <ConnectionsPanel onReady={setReady} />
      <section className="days" aria-label="Days">
        {ready ? (
          <p className="muted">Connections are green. Day cards come in the next milestone.</p>
        ) : (
          <p className="muted">Locked.</p>
        )}
      </section>
    </main>
  );
}
