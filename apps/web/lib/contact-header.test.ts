import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import * as contactCore from '@blueyvatar/core/profile-contact'
import * as headerCore from '@blueyvatar/core/profile-header'
import * as limits from './profile-limits'
import { validateProfileAll, type ProfileInput } from './records'
import { readProfileForm, runProfileSave, type SaveDeps } from './profile-form'
import { headerAltCheck, buildHeaderRecord } from './header'
import { pageContactLinks, pageHeader, type PublicProfile } from './profile-page'
import { loadPrivateContact } from './public-contact'

const base: ProfileInput = { jobTitle: '', company: '', location: '', pronouns: '', pronunciation: '', timezone: '', interests: '' }
const pub = { did: 'did:plc:a', handle: 'a.test', displayName: null, description: null, avatar: null, jobTitle: null, company: null, location: null, pronouns: null } as PublicProfile
const contact = (o: Partial<limits.ContactValues>): limits.ContactValues => ({ phone: '', phoneShown: false, email: '', emailShown: false, contactFormUrl: '', contactFormShown: false, calendarUrl: '', calendarShown: false, ...o })

describe('limits and lexicon stay in step', () => {
  it('matches core and the lexicon', () => {
    expect(limits.MAX_EMAIL_LENGTH).toBe(contactCore.MAX_EMAIL_LENGTH)
    expect(limits.MAX_CONTACT_URL_LENGTH).toBe(contactCore.MAX_CONTACT_URL_LENGTH)
    expect(limits.CONTACT_TEXT_FIELDS).toEqual(contactCore.CONTACT_FIELDS)
    expect(limits.HEADER_ALT_MAX).toBe(headerCore.HEADER_ALT_MAX)
    expect(limits.HEADER_MAX_BYTES).toBe(headerCore.HEADER_MAX_BYTES)
    expect(limits.HEADER_ASPECT).toBe(headerCore.HEADER_ASPECT)
    expect(limits.HEADER_MIN_WIDTH).toBe(headerCore.HEADER_MIN_WIDTH)
    for (const f of limits.CONTACT_TEXT_FIELDS) expect(limits.CONTACT_SHOWN[f]).toBe(contactCore.CONTACT_SHOWN_KEY[f])
    const lex = JSON.parse(readFileSync(new URL('../../../lexicons/com/blueyvatar/profile.json', import.meta.url), 'utf8'))
    const info = lex.defs.contactInfo.properties
    for (const f of contactCore.CONTACT_FIELDS) {
      expect(info[f], f).toBeDefined()
      expect(info[contactCore.CONTACT_SHOWN_KEY[f]], f).toMatchObject({ type: 'boolean', default: false })
    }
    expect(info.email.maxLength).toBe(contactCore.MAX_EMAIL_LENGTH)
    expect(info.calendarUrl.maxLength).toBe(contactCore.MAX_CONTACT_URL_LENGTH)
    expect(lex.defs.headerImage.properties.image.maxSize).toBe(headerCore.HEADER_MAX_BYTES)
    expect(lex.defs.headerImage.properties.alt.maxGraphemes).toBe(headerCore.HEADER_ALT_MAX)
    expect(lex.defs.headerImage.required).toEqual(['image', 'alt'])
    // Backward compatible: both new fields are optional on the record.
    expect(lex.defs.main.record.required).toEqual(['createdAt'])
    expect(lex.defs.main.record.properties.headerImage.ref).toBe('#headerImage')
    expect(lex.defs.main.record.properties.contact.ref).toBe('#contactInfo')
  })
})

describe('contact validation', () => {
  it('saves filled values with their own flags and drops blank ones', () => {
    const r = validateProfileAll({ ...base, contact: contact({ phone: ' +1 (555) 123-4567 ', phoneShown: true, email: 'a@b.test', calendarUrl: 'https://cal.test/a', calendarShown: true }) })
    expect(r).toEqual({ ok: true, value: { contact: { phone: '+15551234567', phoneShown: true, email: 'a@b.test', emailShown: false, calendarUrl: 'https://cal.test/a', calendarShown: true } } })
  })
  it('stores nothing when every value is blank', () => {
    expect(validateProfileAll({ ...base, contact: contact({}) })).toEqual({ ok: true, value: {} })
  })
  it('reports each bad value with a plain message', () => {
    const r = validateProfileAll({ ...base, contact: contact({ phone: '5551234567', email: 'nope', contactFormUrl: 'http://x.test', calendarUrl: 'javascript:1' }) })
    expect(r.ok).toBe(false)
    if (r.ok) return
    expect(Object.keys(r.errors).sort()).toEqual(['contact.calendarUrl', 'contact.contactFormUrl', 'contact.email', 'contact.phone'])
    expect(r.errors['contact.phone']).toContain('country code')
  })
  it('refuses a Show switch on an empty field', () => {
    const r = validateProfileAll({ ...base, contact: contact({ emailShown: true }) })
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.errors['contact.email']).toMatch(/turn off showing/)
  })
  it('reads the form with every switch off by default', () => {
    const f = new FormData()
    f.set('contact.email', 'a@b.test')
    f.set('contact.phoneShown', 'on')
    expect(readProfileForm(f).contact).toEqual(contact({ email: 'a@b.test', phoneShown: true }))
  })
  it('keeps typed contact values when the save fails', async () => {
    const f = new FormData()
    f.set('contact.phone', '12345')
    const deps: SaveDeps = { limited: async () => null, save: vi.fn(async () => {}), report: () => {}, messageFor: () => 'x', lowContrast: () => false }
    const r = await runProfileSave('did:plc:a', f, deps)
    expect(r.errors?.['contact.phone']).toBeTruthy()
    expect(r.values?.contact.phone).toBe('12345')
    expect(deps.save).not.toHaveBeenCalled()
  })
})

describe('header alt text and record', () => {
  it('requires alt text and caps it', () => {
    expect(headerAltCheck('   ').ok).toBe(false)
    expect(headerAltCheck(' A beach ')).toEqual({ ok: true, value: 'A beach' })
    expect(headerAltCheck('x'.repeat(301)).ok).toBe(false)
    expect(headerAltCheck('x'.repeat(300)).ok).toBe(true)
  })
  it('builds the record value with optional labels and text color', () => {
    const blob = { $type: 'blob' as const, ref: { $link: 'bafkreiabcdefghij' }, mimeType: 'image/jpeg', size: 10 }
    expect(buildHeaderRecord({ blob, alt: 'a', labels: undefined, textColor: null })).toEqual({ image: blob, alt: 'a' })
    expect(buildHeaderRecord({ blob, alt: 'a', labels: { values: [] }, textColor: '#ffffff' })).toEqual({ image: blob, alt: 'a', labels: { values: [] }, textColor: '#ffffff' })
  })
})

describe('public page helpers', () => {
  it('shows the header only for Plus, only from a signed path, with a permitted text color', () => {
    const p = { ...pub, header: { url: '/img/did%3Aplc%3Aa/bafkreiabcdefghij/sig/h1500.webp', alt: 'A beach', textColor: '#ffffff' } }
    expect(pageHeader(p, true)).toEqual({ url: '/img/did%3Aplc%3Aa/bafkreiabcdefghij/sig/h1500.webp', alt: 'A beach', textColor: '#ffffff' })
    expect(pageHeader(p, false)).toBeNull()
    expect(pageHeader({ ...p, header: { ...p.header, url: 'https://evil.test/x.png' } }, true)).toBeNull()
    expect(pageHeader({ ...p, header: { ...p.header, textColor: 'red' } }, true)?.textColor).toBeNull()
    expect(pageHeader(pub, true)).toBeNull()
    expect(pageHeader({ ...pub, header: null }, true)).toBeNull()
  })
  it('lists only https form and calendar links, and never an email or phone from the JSON', () => {
    expect(pageContactLinks({ ...pub, contact: { contactFormUrl: 'https://x.test/f', calendarUrl: 'http://x.test/c', email: 'a@b.test', phone: '+15551234567' } })).toEqual({ contactFormUrl: 'https://x.test/f' })
    expect(pageContactLinks(pub)).toEqual({})
  })
})

describe('loadPrivateContact (the HTML page only)', () => {
  const didDoc = { service: [{ id: '#atproto_pds', type: 'AtprotoPersonalDataServer', serviceEndpoint: 'https://pds.example.com' }] }
  const fetcher = (record: unknown, status = 200) =>
    vi.fn(async (url: string | URL) => {
      const u = String(url)
      if (u.startsWith('https://plc.directory/')) return new Response(JSON.stringify(didDoc), { status: 200 })
      expect(u).toContain('https://pds.example.com/xrpc/com.atproto.repo.getRecord')
      expect(u).toContain('collection=com.blueyvatar.profile')
      return new Response(JSON.stringify(record), { status })
    }) as unknown as typeof fetch

  it('returns only the phone and email the owner switched on', async () => {
    const f = fetcher({ value: { contact: { phone: '+15551234567', phoneShown: true, email: 'a@b.test', emailShown: false, calendarUrl: 'https://c.test/', calendarShown: true } } })
    const c = await loadPrivateContact('did:plc:abc', f)
    expect(c).toMatchObject({ phone: '+15551234567', email: null })
  })
  it('returns null when nothing is shown, the record is missing, or the read fails', async () => {
    expect(await loadPrivateContact('did:plc:notshown', fetcher({ value: { contact: { email: 'a@b.test' } } }))).toBeNull()
    expect(await loadPrivateContact('did:plc:missing', fetcher({ error: 'RecordNotFound' }, 400))).toBeNull()
    const boom = (async () => { throw new Error('network') }) as unknown as typeof fetch
    expect(await loadPrivateContact('did:plc:netfail', boom)).toBeNull()
  })
  it('reuses a DID result for five minutes instead of fetching again', async () => {
    const f = fetcher({ value: { contact: { email: 'a@b.test', emailShown: true } } })
    await loadPrivateContact('did:plc:cached', f)
    await loadPrivateContact('did:plc:cached', f)
    expect(f).toHaveBeenCalledTimes(2)
  })
})
