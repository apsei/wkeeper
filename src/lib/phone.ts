import { badRequest } from '../errors'

const PHONE_ERROR = 'номер должен содержать 10 цифр или 11 цифр начиная с 7/8'

/** Normalizes a Russian phone number to +7-XXX-XXX-XX-XX or throws a 400 error. */
export function normalizePhone(raw: unknown): string {
  const digits = String(raw ?? '').replace(/\D/g, '')
  let rest: string
  if (digits.length === 11 && (digits.startsWith('7') || digits.startsWith('8'))) {
    rest = digits.slice(1)
  } else if (digits.length === 10) {
    rest = digits
  } else {
    throw badRequest(PHONE_ERROR)
  }
  return `+7-${rest.slice(0, 3)}-${rest.slice(3, 6)}-${rest.slice(6, 8)}-${rest.slice(8, 10)}`
}
