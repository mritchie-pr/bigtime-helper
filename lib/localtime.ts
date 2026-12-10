const fmt = new Intl.DateTimeFormat("sv-SE", {
  year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});

/** ISO instant -> local wall clock "YYYY-MM-DDTHH:mm" in the machine's timezone. */
export function toLocal(iso: string): string {
  return fmt.format(new Date(iso)).replace(" ", "T");
}

export function todayLocal(): string {
  return toLocal(new Date().toISOString()).slice(0, 10);
}

export function addDays(date: string, n: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
