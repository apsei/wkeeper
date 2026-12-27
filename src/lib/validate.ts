import { badRequest } from '../errors'

/** Returns a plain object for req.body regardless of what the client sent. */
export function asBody(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
}

export function toInt(value: unknown): number | null {
  if (typeof value === 'number') return Number.isInteger(value) ? value : null
  if (typeof value === 'string' && value.trim() !== '') {
    const n = Number(value)
    return Number.isInteger(n) ? n : null
  }
  return null
}

export function parseIntInRange(value: unknown, name: string, min: number, max: number): number {
  const n = toInt(value)
  if (n === null || n < min || n > max) {
    throw badRequest(`${name} must be an integer between ${min} and ${max}`)
  }
  return n
}

export function parseId(value: unknown, label = 'id'): number {
  const n = toInt(value)
  if (n === null || n < 1) throw badRequest(`invalid ${label}`)
  return n
}

/** undefined / null / '' mean "not provided". */
export function isBlank(value: unknown): boolean {
  return value === undefined || value === null || (typeof value === 'string' && value.trim() === '')
}

export function parseOptionalIntInRange(
  value: unknown,
  name: string,
  min: number,
  max: number,
): number | undefined {
  if (isBlank(value)) return undefined
  return parseIntInRange(value, name, min, max)
}

/** CLI-style query param with a fallback and clamping for out-of-range numbers. */
export function intQuery(value: unknown, fallback: number, min: number, max: number): number {
  const n = toInt(Array.isArray(value) ? value[0] : value)
  if (n === null) return fallback
  return Math.min(max, Math.max(min, n))
}

/** Query param that must be a valid integer in range when present. */
export function optionalIntQuery(
  value: unknown,
  name: string,
  min: number,
  max: number,
): number | undefined {
  const raw = Array.isArray(value) ? value[0] : value
  if (isBlank(raw)) return undefined
  return parseIntInRange(raw, name, min, max)
}

export function parseText(
  value: unknown,
  name: string,
  opts: { required?: boolean; max?: number } = {},
): string | undefined {
  const { required = false, max = 500 } = opts
  if (value === undefined || value === null) {
    if (required) throw badRequest(`${name} required`)
    return undefined
  }
  const text = String(value).trim()
  if (!text) {
    if (required) throw badRequest(`${name} required`)
    return ''
  }
  if (text.length > max) throw badRequest(`${name} is too long (max ${max})`)
  return text
}

export function parseDate(value: unknown, name: string): Date | undefined {
  if (isBlank(value)) return undefined
  const date = new Date(String(value))
  if (Number.isNaN(date.getTime())) throw badRequest(`invalid ${name}`)
  return date
}

/** Escape LIKE wildcards; use together with `ESCAPE '\'` (default in Postgres). */
export function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, '\\$&')
}

export function likePattern(value: string): string {
  return `%${escapeLike(value)}%`
}
