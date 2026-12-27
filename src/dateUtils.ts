const MOSCOW_OFFSET_HOURS = 3

function partsFor(date: Date, timeZone: string, opts: Intl.DateTimeFormatOptions) {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone, ...opts }).formatToParts(date)
  const map: Record<string, string> = {}
  parts.forEach((p) => {
    if (p.type !== 'literal') map[p.type] = p.value
  })
  return map
}

export function startOfDay(date: Date): Date {
  const p = partsFor(date, 'Europe/Moscow', { year: 'numeric', month: '2-digit', day: '2-digit' })
  const y = Number(p.year)
  const m = Number(p.month) - 1
  const d = Number(p.day)
  return new Date(Date.UTC(y, m, d, 0 - MOSCOW_OFFSET_HOURS, 0, 0, 0))
}

export function endOfDay(date: Date): Date {
  const p = partsFor(date, 'Europe/Moscow', { year: 'numeric', month: '2-digit', day: '2-digit' })
  const y = Number(p.year)
  const m = Number(p.month) - 1
  const d = Number(p.day)
  return new Date(Date.UTC(y, m, d, 23 - MOSCOW_OFFSET_HOURS, 59, 59, 999))
}

/** Moscow-local calendar month boundaries for the month containing `now`. */
export function moscowMonthBounds(now: Date = new Date()): { start: Date; end: Date } {
  const p = partsFor(now, 'Europe/Moscow', { year: 'numeric', month: '2-digit' })
  const y = Number(p.year)
  const m = Number(p.month) - 1
  // Noon UTC lands on the same calendar date in Moscow (UTC+3), avoiding edge shifts.
  return {
    start: startOfDay(new Date(Date.UTC(y, m, 1, 12))),
    end: endOfDay(new Date(Date.UTC(y, m + 1, 0, 12))),
  }
}
