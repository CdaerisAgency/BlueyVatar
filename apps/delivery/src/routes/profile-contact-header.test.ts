import { describe, expect, it } from 'vitest'
import { headerImagePath, parseHeaderFile } from '@blueyvatar/core/profile-header'
import { verifyImageSig } from '@blueyvatar/core'
import { DID, SECRET, ident, setup } from '../test/harness.js'

const EMAIL = 'alice.private@mail.test'
const PHONE = '+15551230000'
const PHONE_SPACED = '+1 (555) 123-0000'
const FORM = 'https://alice.test/contact'
const CAL = 'https://cal.test/alice'
const HEADER_CID = 'bafkreiheader123456'

type Setup = ReturnType<typeof setup>
function withOwn(s: Setup, own: Record<string, unknown> | null | 'throw') {
  const bsky = s.deps.resolver.getRecord
  s.deps.resolver.getRecord = async (i, collection, rkey) => {
    if (collection === 'com.blueyvatar.profile') {
      if (own === 'throw') throw new Error('pds down')
      return own
    }
    return bsky(i, collection, rkey)
  }
}
const contact = (o: Record<string, unknown>) => ({ createdAt: '2026-01-01T00:00:00Z', contact: o })
const allShown = contact({ phone: PHONE_SPACED, phoneShown: true, email: EMAIL, emailShown: true, contactFormUrl: FORM, contactFormShown: true, calendarUrl: CAL, calendarShown: true })

describe('contact info on /profile (issue #290)', () => {
  it('never puts email or phone in the JSON, JSON export, or Markdown, and lists only the form and calendar links', async () => {
    const s = setup()
    withOwn(s, allShown)
    for (const path of ['/profile/alice.test', '/profile/alice.test.json', '/profile/alice.test.md', '/profile/alice.test?format=md']) {
      const res = await s.app.request(path)
      expect(res.status, path).toBe(200)
      const text = await res.text()
      expect(text, path).not.toContain(EMAIL)
      expect(text, path).not.toContain('alice.private')
      expect(text, path).not.toContain('5551230000')
      expect(text, path).not.toContain('555')
      expect(text, path).toContain(FORM)
      expect(text, path).toContain(CAL)
    }
    const json = await (await s.app.request('/profile/alice.test')).json()
    expect(json.contact).toEqual({ contactFormUrl: FORM, calendarUrl: CAL })
  })

  it('puts the same contact fields in the XML export as in the JSON, and never email or phone', async () => {
    const s = setup()
    withOwn(s, allShown)
    const json = await (await s.app.request('/profile/alice.test.json')).json()
    for (const path of ['/profile/alice.test.xml', '/profile/alice.test?format=xml']) {
      const res = await s.app.request(path)
      expect(res.status, path).toBe(200)
      const xml = await res.text()
      expect(xml, path).not.toContain(EMAIL)
      expect(xml, path).not.toContain('alice.private')
      expect(xml, path).not.toContain('5551230000')
      expect(xml, path).not.toContain('555')
      expect(xml, path).not.toMatch(/<(email|phone)\b/)
      const block = xml.match(/ {2}<contact>\n([\s\S]*?) {2}<\/contact>\n/)
      expect(block, path).not.toBeNull()
      const fields = Object.fromEntries([...block![1]!.matchAll(/<(\w+)>([^<]*)<\/\1>/g)].map((m) => [m[1], m[2]]))
      expect(fields, path).toEqual(json.contact)
    }
  })

  it('leaves the XML contact element out when the JSON has no contact', async () => {
    const s = setup()
    withOwn(s, contact({ phone: PHONE, phoneShown: true, email: EMAIL, emailShown: true }))
    const json = await (await s.app.request('/profile/alice.test.json')).json()
    expect(json.contact).toBeUndefined()
    const xml = await (await s.app.request('/profile/alice.test.xml')).text()
    expect(xml).not.toContain('<contact')
    expect(xml).not.toContain(EMAIL)
    expect(xml).not.toContain('5551230000')
  })

  it('puts the shown phone and email, with the form and calendar links, in the vCard', async () => {
    const s = setup()
    withOwn(s, allShown)
    const text = await (await s.app.request('/profile/alice.test.vcf')).text()
    expect(text).toContain(`TEL;VALUE=uri:tel:${PHONE}\r\n`)
    expect(text).toContain(`EMAIL:${EMAIL}\r\n`)
    expect(text).toContain(`CALURI:${CAL}\r\n`)
    expect(text).toContain(`CONTACT-URI:${FORM}\r\n`)
  })

  it('shows nothing, anywhere, for a field whose switch is off', async () => {
    const s = setup()
    withOwn(s, contact({ phone: PHONE, phoneShown: false, email: EMAIL, calendarUrl: CAL, calendarShown: false, contactFormUrl: FORM, contactFormShown: true }))
    for (const path of ['/profile/alice.test', '/profile/alice.test.md', '/profile/alice.test.json', '/profile/alice.test.vcf', '/profile/alice.test.xml']) {
      const text = await (await s.app.request(path)).text()
      expect(text, path).not.toContain(EMAIL)
      expect(text, path).not.toContain('5551230000')
      expect(text, path).not.toContain(CAL)
    }
    const vcf = await (await s.app.request('/profile/alice.test.vcf')).text()
    expect(vcf).not.toMatch(/^(TEL|EMAIL|CALURI)/m)
    expect(vcf).toContain(`CONTACT-URI:${FORM}`)
    expect((await (await s.app.request('/profile/alice.test')).json()).contact).toEqual({ contactFormUrl: FORM })
  })

  it('ignores invalid stored values and answers contact null when nothing is shown', async () => {
    const s = setup()
    withOwn(s, contact({ phone: '5551230000', phoneShown: true, email: 'not an email', emailShown: true, contactFormUrl: 'http://insecure.test/', contactFormShown: true }))
    const body = await (await s.app.request('/profile/alice.test')).json()
    expect(body.contact).toBeNull()
    const vcf = await (await s.app.request('/profile/alice.test.vcf')).text()
    expect(vcf).not.toMatch(/^(TEL|EMAIL|CALURI|CONTACT-URI)/m)
    withOwn(s, 'throw')
    expect((await (await s.app.request('/profile/alice.test')).json()).contact).toBeNull()
  })
})

describe('header image on /profile (issue #289)', () => {
  const header = (o: Record<string, unknown> = {}) => ({
    createdAt: '2026-01-01T00:00:00Z',
    headerImage: { image: { $type: 'blob', ref: { $link: HEADER_CID }, mimeType: 'image/jpeg', size: 5000 }, alt: 'A mountain ridge', textColor: '#ffffff', ...o },
  })

  it('returns a signed 3:1 header path for a Plus profile', async () => {
    const s = setup()
    s.index.plusSubscribers.add(DID)
    withOwn(s, header())
    const body = await (await s.app.request('/profile/alice.test')).json()
    expect(body.header).toMatchObject({ width: 1500, height: 500, alt: 'A mountain ridge', textColor: '#ffffff' })
    const m = /^\/img\/([^/]+)\/([^/]+)\/([^/]+)\/(h1500\.webp)$/.exec(body.header.url)
    expect(m).not.toBeNull()
    expect(decodeURIComponent(m![1]!)).toBe(DID)
    expect(m![2]).toBe(HEADER_CID)
    expect(verifyImageSig(SECRET, DID, HEADER_CID, 'h1500.webp', m![3]!)).toBe('')
    expect(parseHeaderFile('h1500.webp')).toEqual({ width: 1500, quality: undefined, format: 'webp' })
  })

  it('omits the header when the account is not on Plus', async () => {
    const s = setup()
    withOwn(s, header())
    expect((await (await s.app.request('/profile/alice.test')).json()).header).toBeNull()
  })

  it('applies the avatar rating rule, blocked images, and a failed record read', async () => {
    const s = setup()
    s.index.plusSubscribers.add(DID)
    const rated = header({ labels: { $type: 'com.atproto.label.defs#selfLabels', values: [{ val: 'sexual' }] } })
    withOwn(s, rated)
    expect((await (await s.app.request('/profile/alice.test')).json()).header).toBeNull()
    withOwn(s, header())
    s.index.blocked.add(`${DID}/${HEADER_CID}`)
    expect((await (await s.app.request('/profile/alice.test')).json()).header).toBeNull()
    s.index.blocked.clear()
    expect((await (await s.app.request('/profile/alice.test')).json()).header).not.toBeNull()
    withOwn(s, 'throw')
    expect((await (await s.app.request('/profile/alice.test')).json()).header).toBeNull()
  })

  it('drops a text color that is not one the contrast check can store', async () => {
    const s = setup()
    s.index.plusSubscribers.add(DID)
    withOwn(s, header({ textColor: '#ff0000' }))
    expect((await (await s.app.request('/profile/alice.test')).json()).header.textColor).toBeNull()
  })

  it('leaves the header out of every export', async () => {
    const s = setup()
    s.index.plusSubscribers.add(DID)
    withOwn(s, header())
    for (const ext of ['json', 'md', 'vcf']) {
      const text = await (await s.app.request(`/profile/alice.test.${ext}`)).text()
      expect(text, ext).not.toContain(HEADER_CID)
      expect(text, ext).not.toContain('h1500')
    }
    expect(ident.did).toBe(DID)
  })
})

describe('/img header files (issue #289)', () => {
  it('serves a signed header at 3:1 with no square crop', async () => {
    const s = setup()
    const jobs: { size: number; height?: number; crop?: unknown }[] = []
    s.deps.resize = async (job) => {
      jobs.push(job)
      return new Uint8Array([7])
    }
    s.index.images.set(DID, [{ rkey: 'x', cid: HEADER_CID, mimeType: 'image/jpeg', rating: 'g', isDefault: false, crop: { x: 100, y: 100, size: 5000 }, createdAt: '2026-01-01T00:00:00Z' }])
    const res = await s.app.request(headerImagePath(SECRET, DID, HEADER_CID, 1500, 'webp'))
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('image/webp')
    expect(jobs).toHaveLength(1)
    expect(jobs[0]).toMatchObject({ size: 1500, height: 500 })
    expect(jobs[0]!.crop).toBeUndefined()
    await s.app.request(headerImagePath(SECRET, DID, HEADER_CID, 500, 'png'))
    expect(jobs[1]).toMatchObject({ size: 500, height: 167 })
  })

  it('refuses a header path whose width was edited after signing, and one with a made-up signature', async () => {
    const s = setup()
    const odd = headerImagePath(SECRET, DID, HEADER_CID, 1500, 'webp').replace('h1500', 'h900')
    expect((await s.app.request(odd)).status).toBe(403) // edited after signing
    const ok = await s.app.request('/img/did%3Aplc%3Aabc123/' + HEADER_CID + '/AAAAAAAAAAAAAAAAAAAAAA/h1500.webp')
    expect(ok.status).toBe(403)
  })

  it('does not serve a blocked header blob', async () => {
    const s = setup()
    s.index.blocked.add(`${DID}/${HEADER_CID}`)
    expect((await s.app.request(headerImagePath(SECRET, DID, HEADER_CID, 1500, 'webp'))).status).toBe(404)
  })
})
