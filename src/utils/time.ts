/**
 * Formats a non-negative integer count of minutes into `h:mm` with proper hour rollover.
 * Example: 90 -> "1:30", 0 -> "0:00", 605 -> "10:05".
 */
export function formatMinutes(totalMinutes: number): string {
  const safeMinutes = Number.isFinite(totalMinutes) ? Math.max(0, Math.round(totalMinutes)) : 0
  const hours = Math.floor(safeMinutes / 60)
  const mins = safeMinutes % 60
  return `${hours}:${String(mins).padStart(2, '0')}`
}

/**
 * Parses user-entered time into total integer minutes.
 * Accepts:
 * - "h:mm" (e.g. "1:30", "0:45", or rollover like "1:90" -> 150)
 * - plain non-negative integer minutes (e.g. "90" -> 90)
 * - human shorthand ("1h 30m", "2h", "45m")
 * Returns null when the input cannot be parsed cleanly.
 */
export function parseTimeInput(raw: string): number | null {
  const trimmed = raw.trim()
  if (!trimmed) return null

  // h:mm format (allows multi-digit hours and minute rollover)
  const colonMatch = /^(\d+):(\d{1,2})$/.exec(trimmed)
  if (colonMatch) {
    const hours = Number(colonMatch[1])
    const mins = Number(colonMatch[2])
    if (!Number.isSafeInteger(hours) || !Number.isSafeInteger(mins)) return null
    return hours * 60 + mins
  }

  // Plain integer minutes
  if (/^\d+$/.test(trimmed)) {
    const mins = Number(trimmed)
    return Number.isSafeInteger(mins) ? mins : null
  }

  // Shorthand like "1h 30m", "2h", "45m"
  const humanMatch = /^(?:(\d+)\s*h)?\s*(?:(\d+)\s*m)?$/i.exec(trimmed)
  if (humanMatch && (humanMatch[1] !== undefined || humanMatch[2] !== undefined)) {
    const hours = humanMatch[1] ? Number(humanMatch[1]) : 0
    const mins = humanMatch[2] ? Number(humanMatch[2]) : 0
    if (!Number.isSafeInteger(hours) || !Number.isSafeInteger(mins)) return null
    return hours * 60 + mins
  }

  return null
}

/**
 * Computes completed whole minutes between start and end timestamps.
 */
export function computeElapsedMinutes(startedAtMs: number, endedAtMs: number = Date.now()): number {
  const diffMs = Math.max(0, endedAtMs - startedAtMs)
  return Math.floor(diffMs / 60_000)
}

/**
 * Accumulates elapsed seconds from a timer run onto existing minutes and remainder seconds (0-59),
 * rolling over every full 60 seconds into a minute so short runs never falsely inflate into minutes.
 */
export function accumulateElapsedTime(
  currentMinutes: number,
  currentRemainderSeconds: number,
  startedAtMs: number,
  endedAtMs: number = Date.now(),
): {
  minutes: number
  remainderSeconds: number
  addedMinutes: number
  elapsedSeconds: number
} {
  const safeMinutes = Number.isFinite(currentMinutes) ? Math.max(0, Math.round(currentMinutes)) : 0
  const safeRemainder = Number.isFinite(currentRemainderSeconds)
    ? Math.max(0, Math.floor(currentRemainderSeconds))
    : 0
  const elapsedSeconds = Math.max(0, Math.floor((endedAtMs - startedAtMs) / 1000))
  const totalSeconds = safeMinutes * 60 + safeRemainder + elapsedSeconds
  const nextMinutes = Math.floor(totalSeconds / 60)
  const nextRemainder = totalSeconds % 60

  return {
    minutes: nextMinutes,
    remainderSeconds: nextRemainder,
    addedMinutes: Math.max(0, nextMinutes - safeMinutes),
    elapsedSeconds,
  }
}

/**
 * Formats an active timer's elapsed duration as `h:mm:ss` for live feedback.
 */
export function formatElapsedSeconds(startedAtMs: number, nowMs: number = Date.now()): string {
  const totalSeconds = Math.max(0, Math.floor((nowMs - startedAtMs) / 1000))
  const hours = Math.floor(totalSeconds / 3600)
  const minutes = Math.floor((totalSeconds % 3600) / 60)
  const seconds = totalSeconds % 60
  return `${hours}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`
}

/**
 * Sums minutes across records safely.
 */
export function sumMinutes(records: ReadonlyArray<{ minutes: number }>): number {
  return records.reduce((acc, record) => {
    const value = Number.isFinite(record.minutes) ? Math.max(0, Math.round(record.minutes)) : 0
    return acc + value
  }, 0)
}
