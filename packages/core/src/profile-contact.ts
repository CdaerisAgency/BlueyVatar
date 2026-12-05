/**
 * Contact info on com.blueyvatar.profile (issue #290).
 *
 * The record holds a `contact` object with up to four values (phone, email, contact form URL,
 * calendar URL). Each value has its own `...Shown` flag and every flag defaults to false, so a
 * value shows publicly only when the owner switched that field on.
 *
 * Anti-scraping rule (owner decision): email and phone leave this module only through
 * `privateContact`, which the HTML profile page and the vCard builder use. `apiContact` is the
 * only shape the profile JSON, the JSON export, and the Markdown export may carry, and it has no
 * email or phone. Import by subpath: `@blueyvatar/core/profile-contact`.
 *
 * Phone numbers are E.164 (ITU-T E.164): a plus sign, a country code that does not start with 0,
 * and at most 15 digits in total. Email is checked structurally only (no whitespace or control
 * characters, one @, at most 254 characters, a dot in the domain); nothing is sent to the address.
 */

export const MAX_PHONE_DIGITS = 15
export const MIN_PHONE_DIGITS = 7
export const MAX_EMAIL_LENGTH = 254
export const MAX_CONTACT_URL_LENGTH = 2048

export const CONTACT_FIELDS = ['phone', 'email', 'contactFormUrl', 'calendarUrl'] as const
export type ContactField = (typeof CONTACT_FIELDS)[number]

/** The `...Shown` record key for each field. */
export const CONTACT_SHOWN_KEY: Record<ContactField, string> = {
  phone: 'phoneShown',
  email: 'emailShown',
  contactFormUrl: 'contactFormShown',
  calendarUrl: 'calendarShown',
}

export type PublicContact = Record<ContactField, string | null>
/** The only contact shape allowed in JSON and Markdown output. Absent keys mean not shown. */
export type ApiContact = { contactFormUrl?: string; calendarUrl?: string }

const CONTROL_OR_SPACE = /[\s\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u

/** `+15551234567` from input such as `+1 (555) 123-4567`, or null when it is not E.164. */
export function normalizePhone(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const t = raw.trim()
  if (!t.startsWith('+') || /[^\d\s().+-]/.test(t) || t.indexOf('+', 1) !== -1) return null
  const digits = t.slice(1).replace(/[\s().-]/g, '')
  if (!/^[1-9]\d*$/.test(digits) || digits.length < MIN_PHONE_DIGITS || digits.length > MAX_PHONE_DIGITS) return null
  return `+${digits}`
}

/** The address as typed (trimmed) when it is structurally an email address, else null. */
export function normalizeEmail(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const t = raw.trim()
  if (!t || t.length > MAX_EMAIL_LENGTH || CONTROL_OR_SPACE.test(t)) return null
  const at = t.indexOf('@')
  if (at < 1 || at !== t.lastIndexOf('@')) return null
  const domain = t.slice(at + 1)
  if (!/^[^.][^@]*\.[^.@]+$/.test(domain) || domain.includes('..')) return null
  return t
}

/** An https URL without credentials, as a normalized string, or null. */
export function normalizeContactUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const t = raw.trim()
  if (!t || t.length > MAX_CONTACT_URL_LENGTH) return null
  try {
    const u = new URL(t)
    return u.protocol === 'https:' && !u.username && !u.password && u.hostname ? u.href : null
  } catch {
    return null
  }
}

const NORMALIZERS: Record<ContactField, (v: unknown) => string | null> = {
  phone: normalizePhone,
  email: normalizeEmail,
  contactFormUrl: normalizeContactUrl,
  calendarUrl: normalizeContactUrl,
}

/**
 * Every field the owner switched on and that is still valid. Hidden is the default: a flag that is
 * not exactly `true` hides the field. Never put the result in JSON or Markdown; use `apiContact`.
 */
export function privateContact(record: unknown): PublicContact {
  const c = (record && typeof record === 'object' ? record : {}) as Record<string, unknown>
  const out: PublicContact = { phone: null, email: null, contactFormUrl: null, calendarUrl: null }
  for (const f of CONTACT_FIELDS) {
    if (c[CONTACT_SHOWN_KEY[f]] === true) out[f] = NORMALIZERS[f](c[f])
  }
  return out
}

/** Reads `contact` off a raw com.blueyvatar.profile record value. */
export const privateContactOf = (profileRecord: { contact?: unknown } | null | undefined): PublicContact => privateContact(profileRecord?.contact)

/** The API-safe part of a contact set: the form and calendar URLs only. Null when neither is shown. */
export function apiContact(c: Partial<PublicContact> | null | undefined): ApiContact | null {
  const out: ApiContact = {}
  const form = normalizeContactUrl(c?.contactFormUrl)
  const cal = normalizeContactUrl(c?.calendarUrl)
  if (form) out.contactFormUrl = form
  if (cal) out.calendarUrl = cal
  return Object.keys(out).length ? out : null
}
