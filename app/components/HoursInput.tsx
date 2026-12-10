"use client";

import { useState } from "react";

const toHours = (minutes: number) => String(Math.round((minutes / 60) * 100) / 100);

/**
 * Hours field backed by minutes. Typing is free-form; the value is rounded to the nearest
 * quarter hour (BigTime's granularity) when you leave the field or press Enter.
 */
export default function HoursInput({
  minutes,
  onCommit,
  className = "mins",
}: {
  minutes: number;
  onCommit: (minutes: number) => void;
  className?: string;
}) {
  const [draft, setDraft] = useState<string | null>(null);

  const commit = () => {
    if (draft === null) return;
    const hours = Number(draft.replace(",", "."));
    setDraft(null);
    if (!Number.isFinite(hours) || hours <= 0) return;
    onCommit(Math.max(15, Math.round((hours * 60) / 15) * 15));
  };

  return (
    <input
      className={className}
      type="text"
      inputMode="decimal"
      value={draft ?? toHours(minutes)}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") e.currentTarget.blur();
        if (e.key === "Escape") setDraft(null);
      }}
      aria-label="Hours"
    />
  );
}
