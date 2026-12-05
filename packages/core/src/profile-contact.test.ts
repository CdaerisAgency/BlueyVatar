import { describe, expect, it } from 'vitest'
import { apiContact, normalizeContactUrl, normalizeEmail, normalizePhone, privateContact, privateContactOf } from './profile-contact.js'
import { buildJsonExport, buildMarkdown, buildVcard, toExportProfile } from './profile-export.js'

describe('E.164 phone numbers', () => {
  it('accepts a plus, a country code, and 7 to 15 digits, and strips separators', () => {
    expect(normalizePhone('+15551234567')).toBe('+15551234567')
    expect(normalizePhone(' +1 (555) 123-4567 ')).toBe('+15551234567')
    expect(normalizePhone('+44.20.7946.0958')).toBe('+442079460958')
    expect(normalizePhone('+1234567')).toBe('+1234567')
    expect(normalizePhone('+123456789012345')).toBe('+123456789012345')
  })
  it('rejects everything else', () => {
    for (const bad of ['5551234567', '+0555123456', '+1234', '+1234567890123456', '+1 555 abc 4567', '++15551234567', '+1555+1234567', '', '+', null, 5551234567]) {
      expect(normalizePhone(bad), String(bad)).toBeNull()
    }
  })
})

describe('email and https URLs', () => {
  it('checks the shape of an email address', () => {
    expect(normalizeEmail(' a@b.test ')).toBe('a@b.test')
    for (const bad of ['a', 'a@b', '@b.test', 'a@@b.test', 'a b@c.test', 'a@b..test', 'a@.test', `${'a'.repeat(250)}@b.test`, 'a@b.test\nBcc: x@y.test', null]) {
      expect(normalizeEmail(bad), String(bad)).toBeNull()
    }
  })
  it('accepts https only, without credentials', () => {
    expect(normalizeContactUrl('https://x.test/form?a=1')).toBe('https://x.test/form?a=1')
    for (const bad of ['http://x.test', 'javascript:alert(1)', 'https://u:p@x.test', 'x.test', '', `https://x.test/${'a'.repeat(2100)}`, null]) {
      expect(normalizeContactUrl(bad), String(bad)).toBeNull()
    }
  })
})

describe('hidden by default', () => {
  const record = { phone: '+15551234567', email: 'a@b.test', contactFormUrl: 'https://x.test/f', calendarUrl: 'https://x.test/c' }
  it('shows nothing unless a flag is exactly true', () => {
    expect(privateContact(record)).toEqual({ phone: null, email: null, contactFormUrl: null, calendarUrl: null })
    expect(privateContact({ ...record, phoneShown: 'true', emailShown: 1, contactFormShown: false })).toEqual({ phone: null, email: null, contactFormUrl: null, calendarUrl: null })
    expect(privateContact(null)).toEqual({ phone: null, email: null, contactFormUrl: null, calendarUrl: null })
    expect(privateContactOf({})).toEqual({ phone: null, email: null, contactFormUrl: null, calendarUrl: null })
  })
  it('shows each field on its own flag and drops invalid values', () => {
    const c = privateContact({ ...record, phoneShown: true, calendarShown: true, emailShown: true, email: 'nope' })
    expect(c).toEqual({ phone: '+15551234567', email: null, contactFormUrl: null, calendarUrl: 'https://x.test/c' })
  })
  it('apiContact never carries email or phone', () => {
    const all = privateContact({ ...record, phoneShown: true, emailShown: true, contactFormShown: true, calendarShown: true })
    expect(apiContact(all)).toEqual({ contactFormUrl: 'https://x.test/f', calendarUrl: 'https://x.test/c' })
    expect(apiContact({ phone: '+15551234567', email: 'a@b.test' })).toBeNull()
  })
})

describe('exports (issue #290)', () => {
  const contactJson = { contactFormUrl: 'https://x.test/f', calendarUrl: 'https://x.test/c' }
  const profile = { handle: 'a.test', displayName: 'Alice', contact: contactJson }
  const src = (priv?: object) => ({ profile, deliveryOrigin: 'https://img.test', profileBaseUrl: 'https://bv.test', ...(priv ? { privateContact: priv } : {}) })
  const priv = { phone: '+15551234567', email: 'secret@mail.test' }

  it('writes phone and email to the vCard only when they are passed', () => {
    const withPriv = buildVcard(toExportProfile(src(priv)))
    expect(withPriv).toContain('TEL;VALUE=uri:tel:+15551234567\r\n')
    expect(withPriv).toContain('EMAIL:secret@mail.test\r\n')
    expect(withPriv).toContain('CALURI:https://x.test/c\r\n')
    expect(withPriv).toContain('CONTACT-URI:https://x.test/f\r\n')
    const without = buildVcard(toExportProfile(src()))
    expect(without).not.toMatch(/TEL|EMAIL/)
    expect(without).toContain('CALURI:')
  })
  it('keeps phone and email out of JSON and Markdown even when they are passed in', () => {
    const p = toExportProfile(src(priv))
    expect(p.contact?.email).toBe('secret@mail.test')
    for (const out of [buildJsonExport(p), buildMarkdown(p)]) {
      expect(out).not.toContain('secret@mail.test')
      expect(out).not.toContain('15551234567')
      expect(out).toContain('https://x.test/f')
      expect(out).toContain('https://x.test/c')
    }
    expect(JSON.parse(buildJsonExport(p)).contact).toEqual(contactJson)
  })
  it('adds no contact key when nothing is shown and ignores an invalid phone or email', () => {
    const p = toExportProfile({ profile: { handle: 'a.test' }, deliveryOrigin: 'https://img.test', profileBaseUrl: 'https://bv.test', privateContact: { phone: '555', email: 'x' } })
    expect(p.contact).toBeUndefined()
    expect(JSON.parse(buildJsonExport(p)).contact).toBeUndefined()
    expect(buildMarkdown(p)).not.toContain('Contact')
  })
  it('lists only links under Markdown Contact and folds nothing else', () => {
    const md = buildMarkdown(toExportProfile(src(priv)))
    expect(md).toContain('## Contact')
    expect(md).toContain('[Contact form](https://x.test/f)')
    expect(md).toContain('[Calendar](https://x.test/c)')
  })
})
