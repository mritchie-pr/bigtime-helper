"use client";

import { useState } from "react";
import ConnectionsPanel from "./components/ConnectionsPanel";
import DayCards from "./components/DayCards";

export default function Home() {
  const [ready, setReady] = useState(false);
  return (
    <main className="container">
      <h1>BigTime Timesheet Helper</h1>
      <ConnectionsPanel onReady={setReady} />
      <section className="days" aria-label="Days">
        {ready ? <DayCards /> : <p className="muted">Day cards are locked until all connections are green.</p>}
      </section>
    </main>
  );
}
