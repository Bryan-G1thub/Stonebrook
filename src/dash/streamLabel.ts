/** "Wednesday 12:11 PM" — weekday and start time, no seconds. */
export function formatStreamTitle(start: number) {
  const date = new Date(start);
  const weekday = date.toLocaleString(undefined, { weekday: "long" });
  const time = date.toLocaleString(undefined, {
    hour: "numeric",
    minute: "2-digit",
  });
  return `${weekday} ${time}`;
}

/** Calendar date, e.g. "12/12/2026". */
export function formatStreamDate(start: number) {
  const date = new Date(start);
  return `${date.getMonth() + 1}/${date.getDate()}/${date.getFullYear()}`;
}

/** Clock time with no seconds, e.g. "12:11 PM". */
export function formatClock(at: number) {
  return new Date(at).toLocaleString(undefined, {
    hour: "numeric",
    minute: "2-digit",
  });
}

export function formatUptime(start: number, now = Date.now()) {
  const mins = Math.max(0, Math.floor((now - start) / 60_000));
  const hours = Math.floor(mins / 60);
  const minutes = mins % 60;
  if (hours <= 0) return `${minutes}m`;
  return `${hours}h ${minutes}m`;
}
