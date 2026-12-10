/** A request time as the reader's local date and time, e.g. "2026/12/10 14:03:09". */
export function formatRequestTime(ms: number): string {
  if (!Number.isFinite(ms)) return '时间未知'
  return new Date(ms).toLocaleString('zh-CN', { hour12: false })
}
