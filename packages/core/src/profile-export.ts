/**
 * Profile exports: JSON, Markdown, vCard, and XML (issues #242 and #296).
 *
 * Every format is built from `ExportProfile`, which `toExportProfile` copies out of the public
 * profile JSON that the delivery API already serves. Only the fields listed in `ExportProfile`
 * can reach an export, and each one is checked again here (https links only, wallets only when
 * the public JSON already lists them). Hidden wallets, email data, DIDs, plan, and anything
 * owner-only are never part of that input, so they cannot appear in a file.
 *
 * XML is XML 1.0 (W3C Recommendation, fifth edition): fixed element names, no namespaces, no DTD,
 * every text value stripped of characters the Char production does not allow and then escaped.
 *
 * vCard rules come from RFC 6350 (vCard 4.0) and RFC 9554. Section numbers are cited next to each
 * property in `buildVcard`. This file has no node: imports so it stays bundle-safe.
 */
import { applyHiddenSections, parseHiddenSections, type HiddenSection } from './profile-sections.js'
import { sanitizeProfileLinks, type ProfileLink } from './links.js'
import { cleanWallet, sanitizeLanguages, type ProfileLanguage, type ProfileWallet } from './profile-extras.js'
import { apiContact, normalizeEmail, normalizePhone, type PublicContact } from './profile-contact.js'

export const EXPORT_FORMATS = ['json', 'md', 'vcf', 'xml'] as const
export type ExportFormat = (typeof EXPORT_FORMATS)[number]

export const EXPORT_CONTENT_TYPES: Record<ExportFormat, string> = {
  json: 'application/json; charset=utf-8',
  // text/markdown is registered by RFC 7763. text/vcard is the vCard 4.0 media type (RFC 6350 section 10.1).
  md: 'text/markdown; charset=utf-8',
  vcf: 'text/vcard; charset=utf-8',
  // application/xml is the media type of RFC 7303 section 9.1 for XML that is not meant to be read as text.
  xml: 'application/xml; charset=utf-8',
}

export interface ExportVerifiedAccount {
  platform: string
  url: string
}

/** The public fields of one profile, and nothing else. */
export interface ExportProfile {
  handle: string | null
  profileUrl: string | null
  displayName: string | null
  description: string | null
  avatarUrl: string | null
  location: string | null
  jobTitle: string | null
  company: string | null
  pronouns: string | null
  interests: string[]
  languages: ProfileLanguage[]
  links: ProfileLink[]
  socialLinks: ProfileLink[]
  verifiedAccounts: ExportVerifiedAccount[]
  /** Only wallets the owner chose to show. Always marked not verified. */
  wallets: ProfileWallet[]
  /** Sections the owner hid. The JSON export leaves their keys out; Markdown and vCard skip them. */
  hiddenSections?: HiddenSection[]
  /** Contact fields the owner shows (issue #290). `phone` and `email` are set only for the vCard (see `ExportSource.privateContact`); the JSON and Markdown builders never write them. */
  contact?: PublicContact
}

/** The profile with the arrays of every hidden section emptied, for the Markdown and vCard builders. */
function withoutHidden(p: ExportProfile): ExportProfile {
  const h = parseHiddenSections(p.hiddenSections)
  if (!h.length) return p
  return {
    ...p,
    interests: h.includes('interests') ? [] : p.interests,
    languages: h.includes('languages') ? [] : p.languages,
    links: h.includes('links') ? [] : p.links,
    socialLinks: h.includes('links') ? [] : p.socialLinks,
    verifiedAccounts: h.includes('verifiedAccounts') ? [] : p.verifiedAccounts,
    wallets: h.includes('wallets') ? [] : p.wallets,
  }
}

// ---------- input ----------

/** Removes control characters (keeps newline), bidi overrides and isolates, and the byte order mark. */
function stripUnsafe(s: string): string {
  return s
    .replace(/\r\n|[\r\u0085\u2028\u2029]/g, '\n')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069\ufeff]/g, '')
}

function text(v: unknown, multiline = false, max = 4000): string | null {
  if (typeof v !== 'string') return null
  let s = stripUnsafe(v).trim()
  if (!multiline) s = s.replace(/\s*\n\s*/g, ' ')
  if (s.length > max) s = [...s].slice(0, max).join('')
  return s === '' ? null : s
}

function httpsUrl(v: unknown): string | null {
  if (typeof v !== 'string') return null
  try {
    const u = new URL(v.trim())
    return u.protocol === 'https:' && !u.username && !u.password && u.hostname ? u.href : null
  } catch {
    return null
  }
}

export interface ExportSource {
  /** The object the delivery /profile route builds. Unknown extra keys are ignored. */
  profile: unknown
  /** Origin that relative avatar paths are resolved against (the delivery service's public origin). */
  deliveryOrigin: string
  /** Origin of the profile pages, such as https://blueyvatar.com. */
  profileBaseUrl: string
  /** Sections to leave out. Defaults to the `hiddenSections` value inside `profile`. */
  hiddenSections?: unknown
  /** Shown phone and email, passed only when building a vCard. Leave it out for every other format. */
  privateContact?: { phone?: unknown; email?: unknown } | null
}

/** Copy the public fields out of the profile JSON. Everything else in it is dropped. */
export function toExportProfile(src: ExportSource): ExportProfile {
  const raw = (src.profile && typeof src.profile === 'object' ? src.profile : {}) as Record<string, unknown>
  const hiddenSections = parseHiddenSections(src.hiddenSections !== undefined ? src.hiddenSections : raw.hiddenSections)
  const p = applyHiddenSections(raw, hiddenSections)
  const handle = text(p.handle)
  let avatarUrl: string | null = null
  const av = p.avatar
  if (av && typeof av === 'object' && typeof (av as { url?: unknown }).url === 'string') {
    const path = (av as { url: string }).url
    // Signed delivery paths only, never an arbitrary URL.
    if (path.startsWith('/img/')) {
      try {
        const u = new URL(path, src.deliveryOrigin)
        // http is accepted for local development only; production origins are https.
        avatarUrl = u.protocol === 'https:' || u.protocol === 'http:' ? u.href : null
      } catch {
        avatarUrl = null
      }
    }
  }
  const base = src.profileBaseUrl.replace(/\/+$/, '')
  const wallets: ProfileWallet[] = []
  if (Array.isArray(p.wallets)) {
    for (const w of p.wallets.slice(0, 10)) {
      if (w && typeof w === 'object' && (w as { visible?: unknown }).visible === false) continue
      const c = cleanWallet(w && typeof w === 'object' ? { ...(w as object), visible: true } : null)
      if (c) wallets.push({ chain: c.chain, address: c.address, label: c.label, verified: false })
    }
  }
  const verified: ExportVerifiedAccount[] = []
  if (Array.isArray(p.verifiedAccounts)) {
    for (const a of p.verifiedAccounts) {
      if (!a || typeof a !== 'object') continue
      const { platform, uri, hidden } = a as { platform?: unknown; uri?: unknown; hidden?: unknown }
      const url = httpsUrl(uri)
      const name = text(platform, false, 64)
      if (hidden === true || !url || !name) continue
      verified.push({ platform: name, url })
    }
  }
  const interests = Array.isArray(p.interests)
    ? p.interests.map((i) => text(i, false, 50)).filter((i): i is string => i !== null).slice(0, 20)
    : []
  return {
    handle,
    profileUrl: handle ? `${base}/p/${encodeURIComponent(handle)}` : null,
    displayName: text(p.displayName, false, 640),
    description: text(p.description, true),
    avatarUrl,
    location: text(p.location),
    jobTitle: text(p.jobTitle),
    company: text(p.company),
    pronouns: text(p.pronouns),
    interests,
    languages: sanitizeLanguages(p.languages),
    links: sanitizeProfileLinks(p.links),
    socialLinks: sanitizeProfileLinks(p.socialLinks),
    verifiedAccounts: verified,
    wallets,
    ...(hiddenSections.length ? { hiddenSections } : {}),
    ...exportContact(p.contact, src.privateContact),
  }
}

/** The `contact` key of an export: shown form and calendar URLs from the profile JSON, plus phone and email when given. Nothing when empty. */
function exportContact(fromJson: unknown, priv: ExportSource['privateContact']): { contact?: PublicContact } {
  const api = apiContact(fromJson && typeof fromJson === 'object' ? (fromJson as Partial<PublicContact>) : null)
  const contact: PublicContact = {
    phone: normalizePhone(priv?.phone),
    email: normalizeEmail(priv?.email),
    contactFormUrl: api?.contactFormUrl ?? null,
    calendarUrl: api?.calendarUrl ?? null,
  }
  return Object.values(contact).some((v) => v !== null) ? { contact } : {}
}

// ---------- JSON ----------

export function buildJsonExport(p: ExportProfile): string {
  // A hidden section is absent from the file, not an empty list (issue #291).
  // Only the form and calendar URLs of `contact` go out: email and phone never appear in JSON (issue #290).
  const { contact, ...rest } = applyHiddenSections(p) as Record<string, unknown> & { contact?: PublicContact }
  const safe = apiContact(contact)
  return JSON.stringify(safe ? { ...rest, contact: safe } : rest, null, 2) + '\n'
}

// ---------- Markdown ----------

/**
 * Backslash-escape every character that can start Markdown or HTML syntax in running text
 * (CommonMark section 2.4: any ASCII punctuation character may be backslash-escaped). The set also
 * covers ':', '/', '@' and '.' so text such as http://x or a@b.c cannot become an automatic link.
 * Newlines are removed by the caller (single-line text) or turned into hard breaks (descriptions).
 */
export function mdEscape(s: string): string {
  return stripUnsafe(s).replace(/[\\`*_{}[\]()<>#+\-.!|~&:@/="'$%^]/g, '\\$&')
}

function mdLine(s: string): string {
  return mdEscape(s.replace(/\s*\n\s*/g, ' '))
}

/** A destination that is safe inside `(...)`: parentheses, angle brackets, and spaces are percent-encoded. */
function mdDest(url: string): string {
  return url.replace(/[()<> \t]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')}`)
}

function mdCode(s: string): string {
  const runs = s.match(/`+/g) ?? []
  const fence = '`'.repeat(Math.max(0, ...runs.map((r) => r.length)) + 1)
  return `${fence} ${s} ${fence}`
}

function languageName(tag: string): string {
  try {
    const n = new Intl.DisplayNames(['en'], { type: 'language' }).of(tag)
    return n && n !== tag ? `${n} (${tag})` : tag
  } catch {
    return tag
  }
}

export function buildMarkdown(profile: ExportProfile): string {
  const p = withoutHidden(profile)
  const out: string[] = []
  const name = p.displayName ?? p.handle ?? 'Profile'
  out.push(`# ${mdLine(name)}`, '')
  const head: string[] = []
  if (p.handle) head.push(mdLine(`@${p.handle}`))
  if (p.profileUrl) head.push(`[Profile page](${mdDest(p.profileUrl)})`)
  if (p.avatarUrl) head.push(`[Avatar](${mdDest(p.avatarUrl)})`)
  if (head.length) out.push(head.join(' · '), '')
  if (p.description) {
    out.push(p.description.split('\n').map((l) => mdEscape(l)).join('\\\n'), '')
  }
  const details: string[] = []
  if (p.pronouns) details.push(`- Pronouns: ${mdLine(p.pronouns)}`)
  if (p.jobTitle) details.push(`- Job title: ${mdLine(p.jobTitle)}`)
  if (p.company) details.push(`- Company: ${mdLine(p.company)}`)
  if (p.location) details.push(`- Location: ${mdLine(p.location)}`)
  if (p.interests.length) details.push(`- Interests: ${p.interests.map(mdLine).join(', ')}`)
  if (details.length) out.push('## Details', '', ...details, '')
  if (p.languages.length) {
    out.push('## Languages', '', ...p.languages.map((l) => `- ${mdLine(languageName(l.tag))}${l.primary ? ' (primary)' : ''}`), '')
  }
  // Contact (issue #290): form and calendar links only. Email and phone never appear in Markdown.
  const contactLinks = apiContact(p.contact)
  if (contactLinks) {
    out.push('## Contact', '')
    if (contactLinks.contactFormUrl) out.push(`- [Contact form](${mdDest(contactLinks.contactFormUrl)})`)
    if (contactLinks.calendarUrl) out.push(`- [Calendar](${mdDest(contactLinks.calendarUrl)})`)
    out.push('')
  }
  const links = [...p.links, ...p.socialLinks]
  const seen = new Set<string>()
  const uniq = links.filter((l) => (seen.has(l.url) ? false : (seen.add(l.url), true)))
  if (uniq.length) out.push('## Links', '', ...uniq.map((l) => `- [${mdLine(l.label)}](${mdDest(l.url)})`), '')
  if (p.verifiedAccounts.length) {
    out.push('## Linked accounts', '', ...p.verifiedAccounts.map((a) => `- [${mdLine(a.platform)}](${mdDest(a.url)})`), '')
  }
  if (p.wallets.length) {
    out.push(
      '## Wallets (not verified)',
      '',
      ...p.wallets.map((w) => `- ${w.label ? `${mdLine(w.label)}, ` : ''}${mdLine(w.chain)}: ${mdCode(w.address)} (not verified)`),
      '',
    )
  }
  return out.join('\n').replace(/\n+$/, '\n')
}

// ---------- vCard ----------

const utf8Len = (cp: number): number => (cp < 0x80 ? 1 : cp < 0x800 ? 2 : cp < 0x10000 ? 3 : 4)

/**
 * Fold one content line (RFC 6350 section 3.2). Physical lines are at most 75 octets, excluding the
 * line break, and a continuation line starts with one space that counts toward the 75. A character
 * is never split across lines. Lines are joined with CRLF.
 */
export function vcardFold(line: string, max = 75): string {
  const parts: string[] = []
  let cur = ''
  let curLen = 0
  for (const ch of line) {
    const n = utf8Len(ch.codePointAt(0)!)
    if (curLen + n > max) {
      parts.push(cur)
      cur = ' '
      curLen = 1
    }
    cur += ch
    curLen += n
  }
  parts.push(cur)
  return parts.join('\r\n')
}

/**
 * Escape a TEXT value (RFC 6350 section 3.4): backslash, comma, and newline. A semicolon is only
 * escaped in compound values (`vcardEscapeComponent`), because the ABNF for `text` (section 4.1)
 * has no escaped semicolon while the `component` rule does. Control characters other than newline
 * are removed, and every line break form becomes the two characters backslash and n.
 */
export function vcardEscapeText(s: string): string {
  return stripUnsafe(s).replace(/[\\,]/g, '\\$&').replace(/\n/g, '\\n')
}

/** Escape one component of a structured value such as ORG or N: TEXT escaping plus the semicolon. */
export function vcardEscapeComponent(s: string): string {
  return vcardEscapeText(s).replace(/;/g, '\\;')
}

/**
 * A parameter value (RFC 6350 section 3.3: `param-value = *SAFE-CHAR / DQUOTE *QSAFE-CHAR DQUOTE`).
 * A double quote cannot appear in either form, so it is replaced with an apostrophe. Values with
 * a comma, semicolon, or colon are quoted. Line breaks are replaced with a space.
 */
export function vcardParamValue(s: string): string {
  const v = stripUnsafe(s).replace(/\n/g, ' ').replace(/"/g, "'")
  return /[,;:]/.test(v) ? `"${v}"` : v
}

/**
 * Build a vCard 4.0 file. Section numbers refer to RFC 6350 unless the line says RFC 9554.
 * Properties without an own line below are not emitted.
 */
export function buildVcard(profile: ExportProfile): string {
  const p = withoutHidden(profile)
  const lines: string[] = []
  const add = (l: string) => lines.push(vcardFold(l))
  add('BEGIN:VCARD') // 6.1.1
  add('VERSION:4.0') // 6.7.9: must come right after BEGIN, value "4.0"
  add(`FN:${vcardEscapeText(p.displayName ?? p.handle ?? 'Unknown')}`) // 6.2.1: required
  // N (6.2.2) is left out on purpose: it SHOULD be present only when the name follows the X.520
  // model, and a free-form display name cannot be split into family and given names without guessing.
  if (p.jobTitle) add(`TITLE:${vcardEscapeText(p.jobTitle)}`) // 6.6.1
  if (p.company) add(`ORG:${vcardEscapeComponent(p.company)}`) // 6.6.4: one component, the organization name
  if (p.pronouns) add(`PRONOUNS:${vcardEscapeText(p.pronouns)}`) // RFC 9554 3.4
  if (p.location) {
    // ADR (6.3.1) has seven structured components and the location is free text, so the components
    // stay empty and the text goes in the LABEL parameter (RFC 9554 4.5).
    add(`ADR;LABEL=${vcardParamValue(p.location)}:;;;;;;`)
  }
  if (p.description) add(`NOTE:${vcardEscapeText(p.description)}`) // 6.7.2
  if (p.interests.length) add(`CATEGORIES:${p.interests.map(vcardEscapeText).join(',')}`) // 6.7.1: text-list
  for (const l of p.languages) add(`LANG${l.primary ? ';PREF=1' : ''}:${l.tag}`) // 6.4.4 with PREF (5.3); tag is RFC 5646
  if (p.avatarUrl) add(`PHOTO:${p.avatarUrl}`) // 6.2.4: a URI, not embedded bytes
  if (p.contact?.phone) add(`TEL;VALUE=uri:tel:${p.contact.phone}`) // 6.4.1: a tel URI (RFC 3966), E.164 digits
  if (p.contact?.email) add(`EMAIL:${vcardEscapeText(p.contact.email)}`) // 6.4.2
  if (p.contact?.calendarUrl) add(`CALURI:${p.contact.calendarUrl}`) // 6.9.3
  if (p.contact?.contactFormUrl) add(`CONTACT-URI:${p.contact.contactFormUrl}`) // RFC 8605 section 2.1: no core vCard property holds a contact form
  // URI values are written as is. RFC 6350 section 6.2.4 shows a data URI with a comma and a
  // semicolon unescaped, and URL-value is a URI (6.7.8), so section 3.4 text escaping does not apply.
  if (p.profileUrl) add(`URL:${p.profileUrl}`) // 6.7.8
  const seen = new Set<string>()
  for (const l of p.links) {
    if (seen.has(l.url)) continue
    seen.add(l.url)
    add(`URL:${l.url}`) // 6.7.8. The RFC has no label parameter for URL, so labels are not exported.
  }
  for (const l of p.socialLinks) {
    if (seen.has(l.url)) continue
    seen.add(l.url)
    add(`SOCIALPROFILE:${l.url}`) // RFC 9554 3.5, default value type URI
  }
  for (const a of p.verifiedAccounts) {
    if (seen.has(a.url)) continue
    seen.add(a.url)
    add(`SOCIALPROFILE;SERVICE-TYPE=${vcardParamValue(a.platform)}:${a.url}`) // RFC 9554 3.5 and 4.9
  }
  for (const w of p.wallets) {
    // No standard property exists for wallets. X- names are allowed by section 6.10 and by the
    // x-name rule in section 3.3.
    const params = [`X-CHAIN=${vcardParamValue(w.chain)}`, ...(w.label ? [`X-LABEL=${vcardParamValue(w.label)}`] : []), 'X-VERIFIED=false']
    add(`X-BLUEYVATAR-WALLET;${params.join(';')}:${vcardEscapeText(w.address)}`)
  }
  add('END:VCARD') // 6.1.2
  return lines.join('\r\n') + '\r\n'
}

// ---------- XML ----------

/**
 * Text that is safe as XML 1.0 character data or an attribute value. Characters outside the
 * Char production (XML 1.0 section 2.2: tab, line feed, carriage return, U+0020 to U+D7FF,
 * U+E000 to U+FFFD, and U+10000 and up) are removed, which also drops lone surrogates, U+FFFE, and
 * U+FFFF. The five predefined entities are written for & < > " and '. Tab and line breaks inside
 * attribute values are written as character references so an XML parser keeps them.
 */
export function xmlEscape(s: string, attribute = false): string {
  let out = ''
  for (const ch of s) {
    const c = ch.codePointAt(0)!
    const ok = c === 0x9 || c === 0xa || c === 0xd || (c >= 0x20 && c <= 0xd7ff) || (c >= 0xe000 && c <= 0xfffd) || (c >= 0x10000 && c <= 0x10ffff)
    if (!ok) continue
    if (ch === '&') out += '&amp;'
    else if (ch === '<') out += '&lt;'
    else if (ch === '>') out += '&gt;'
    else if (ch === '"') out += '&quot;'
    else if (ch === "'") out += '&apos;'
    else if (attribute && (c === 0x9 || c === 0xa || c === 0xd)) out += `&#${c};`
    else out += ch
  }
  return out
}

/**
 * The profile as XML, from the same ExportProfile as the other formats, so the hidden-section and
 * public-field rules are the same. A hidden section has no element, like the JSON export. A field
 * with no value has no element. A visible section with no entries is an empty element.
 * Contact is the JSON's `contact` object: `<contact>` holds `<contactFormUrl>` and `<calendarUrl>`
 * when shown, and is absent when neither is. Email and phone are never written (issue #290).
 * The root is `<profile>`, in no namespace, with no DTD, no processing instruction other than the
 * XML declaration, and no comments.
 */
export function buildXml(profile: ExportProfile): string {
  const h = parseHiddenSections(profile.hiddenSections)
  const p = profile
  const out: string[] = ['<?xml version="1.0" encoding="UTF-8"?>', '<profile>']
  const el = (name: string, v: string | null, indent = 1) => {
    if (v !== null) out.push(`${'  '.repeat(indent)}<${name}>${xmlEscape(v)}</${name}>`)
  }
  const attr = (name: string, v: string) => `${name}="${xmlEscape(v, true)}"`
  el('handle', p.handle)
  el('profileUrl', p.profileUrl)
  el('displayName', p.displayName)
  el('description', p.description)
  el('avatarUrl', p.avatarUrl)
  el('location', p.location)
  el('jobTitle', p.jobTitle)
  el('company', p.company)
  el('pronouns', p.pronouns)
  const list = <T>(section: string, items: T[], one: (t: T) => string) => {
    if (!items.length) out.push(`  <${section}/>`)
    else out.push(`  <${section}>`, ...items.map((t) => `    ${one(t)}`), `  </${section}>`)
  }
  if (!h.includes('interests')) list('interests', p.interests, (i) => `<interest>${xmlEscape(i)}</interest>`)
  if (!h.includes('languages')) list('languages', p.languages, (l) => `<language${l.primary ? ' primary="true"' : ''}>${xmlEscape(l.tag)}</language>`)
  if (!h.includes('links')) {
    list('links', p.links, (l) => `<link ${attr('label', l.label)} ${attr('url', l.url)}/>`)
    list('socialLinks', p.socialLinks, (l) => `<link ${attr('label', l.label)} ${attr('url', l.url)}/>`)
  }
  if (!h.includes('verifiedAccounts')) list('verifiedAccounts', p.verifiedAccounts, (a) => `<account ${attr('platform', a.platform)} ${attr('url', a.url)}/>`)
  if (!h.includes('wallets')) {
    list('wallets', p.wallets, (w) => `<wallet ${attr('chain', w.chain)} ${attr('address', w.address)}${w.label ? ` ${attr('label', w.label)}` : ''} verified="false"/>`)
  }
  // Contact (issue #290): the same fields as the JSON export, the form and calendar URLs only.
  // Email and phone never appear in XML, even when the ExportProfile carries them.
  const contactLinks = apiContact(p.contact)
  if (contactLinks) {
    out.push('  <contact>')
    el('contactFormUrl', contactLinks.contactFormUrl ?? null, 2)
    el('calendarUrl', contactLinks.calendarUrl ?? null, 2)
    out.push('  </contact>')
  }
  out.push('</profile>')
  return out.join('\n') + '\n'
}

export function buildExport(format: ExportFormat, p: ExportProfile): string {
  return format === 'json' ? buildJsonExport(p) : format === 'md' ? buildMarkdown(p) : format === 'xml' ? buildXml(p) : buildVcard(p)
}

/** A file name safe for Content-Disposition: letters, digits, dot, dash, underscore. */
export function exportFileName(handle: string | null, format: ExportFormat): string {
  const base = (handle ?? 'profile').replace(/[^A-Za-z0-9._-]/g, '_').replace(/^\.+/, '').slice(0, 100) || 'profile'
  return `${base}.${format}`
}
