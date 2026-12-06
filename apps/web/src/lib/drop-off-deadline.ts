/** How a drop-off deadline reads next to its status: "due in 5 h", "2 h late", "3 days late". */
export function dueLabel(dueAt: string, now = Date.now()): string {
  const ms = new Date(dueAt).getTime() - now;
  const hours = Math.round(Math.abs(ms) / 3_600_000);
  const text = hours >= 48 ? `${Math.round(hours / 24)} days` : `${hours} h`;
  return ms >= 0 ? `due in ${text}` : `${text} late`;
}
