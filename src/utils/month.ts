/**
 * Month helpers shared by the report table, Jira ticket list, analytics, and exports.
 * Month keys are `YYYY-MM`, taken from the ticket creation timestamp. The key is sliced from the
 * ISO string so it reflects the month shown in Jira instead of shifting with the viewer timezone.
 */

export const ALL_MONTHS = 'ALL'

const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

export function monthKeyOf(iso: string | undefined | null): string {
  const m = /^(\d{4})-(\d{2})/.exec((iso ?? '').trim())
  return m ? `${m[1]}-${m[2]}` : ''
}

/** Date part (`YYYY-MM-DD`) of an ISO timestamp, or empty when unknown. */
export function dateOnlyOf(iso: string | undefined | null): string {
  const m = /^(\d{4}-\d{2}-\d{2})/.exec((iso ?? '').trim())
  return m ? m[1] : ''
}

export function formatMonthLabel(key: string): string {
  const m = /^(\d{4})-(\d{2})$/.exec(key)
  if (!m) return key
  const name = MONTH_NAMES[Number(m[2]) - 1]
  return name ? `${name} ${m[1]}` : key
}

interface RecordDates {
  ticketCreatedAt?: string
  createdAt: string
}

/** A record's "created" moment: the Jira ticket creation time, falling back to when it was added. */
export function recordCreatedIso(record: RecordDates): string {
  return (record.ticketCreatedAt || record.createdAt || '').trim()
}

export function recordMonthKey(record: RecordDates): string {
  return monthKeyOf(recordCreatedIso(record))
}

function createdTimestamp(iso: string): number {
  const t = Date.parse(iso)
  return Number.isFinite(t) ? t : 0
}

/** Newest created first (so newest month first). Stable; does not mutate the input. */
export function sortNewestFirst<T extends RecordDates>(items: ReadonlyArray<T>): T[] {
  return items
    .map((item, index) => ({ item, index, ts: createdTimestamp(recordCreatedIso(item)) }))
    .sort((a, b) => b.ts - a.ts || a.index - b.index)
    .map((entry) => entry.item)
}

/** Distinct month keys present in the items, newest first. */
export function listMonthKeys(keys: ReadonlyArray<string>): string[] {
  return Array.from(new Set(keys.filter(Boolean))).sort((a, b) => b.localeCompare(a))
}

export function filterByMonth<T extends RecordDates>(items: ReadonlyArray<T>, month: string): T[] {
  if (!month || month === ALL_MONTHS) return [...items]
  return items.filter((item) => recordMonthKey(item) === month)
}
