// Client-safe: no imports from @blueyvatar/core or node: modules, so the profile form can bundle it.
export const MAX_INTERESTS = 20
export const MAX_INTEREST_CHARS = 50
/** Room for every interest at full length plus a comma and space between them. */
export const INTERESTS_BOX_MAX_LENGTH = MAX_INTERESTS * MAX_INTEREST_CHARS + (MAX_INTERESTS - 1) * 2

// Languages, social links, and wallets (issue #242). Mirrors lexicons/com/blueyvatar/profile.json
// and packages/core/src/profile-extras.ts (a test keeps the two in step).
export const MAX_LANGUAGES = 10
export const MAX_LANGUAGE_TAG_LENGTH = 35
export const MAX_SOCIAL_LINKS = 10
export const MAX_SOCIAL_LABEL_GRAPHEMES = 50
export const MAX_SOCIAL_URL_LENGTH = 2048
export const MAX_WALLETS = 10
export const MAX_WALLET_CHAIN_GRAPHEMES = 32
export const MAX_WALLET_ADDRESS_GRAPHEMES = 128
export const MAX_WALLET_LABEL_GRAPHEMES = 50

export type LanguageRow = { tag: string; primary: boolean }
export type SocialLinkRow = { label: string; url: string }
export type WalletRow = { chain: string; address: string; label: string; visible: boolean }
export type RowList = 'languages' | 'socialLinks' | 'wallets'

/** Sections the owner can hide. Mirrors HIDDEN_SECTIONS in packages/core/src/profile-sections.ts (a test keeps the two in step). */
export const SECTION_IDS = ['links', 'languages', 'wallets', 'interests', 'gallery', 'verifiedAccounts'] as const
export type SectionId = (typeof SECTION_IDS)[number]

// Contact info (issue #290). Mirrors lexicons/com/blueyvatar/profile.json and packages/core/src/profile-contact.ts (a test keeps them in step).
export const MAX_PHONE_INPUT_LENGTH = 40
export const MAX_EMAIL_LENGTH = 254
export const MAX_CONTACT_URL_LENGTH = 2048
export const CONTACT_TEXT_FIELDS = ['phone', 'email', 'contactFormUrl', 'calendarUrl'] as const
export type ContactTextField = (typeof CONTACT_TEXT_FIELDS)[number]
/** The four values and their own "shown publicly" switches. Every switch starts off. */
export type ContactValues = Record<ContactTextField, string> & Record<`${'phone' | 'email' | 'contactForm' | 'calendar'}Shown`, boolean>
export const EMPTY_CONTACT: ContactValues = {
  phone: '', phoneShown: false, email: '', emailShown: false, contactFormUrl: '', contactFormShown: false, calendarUrl: '', calendarShown: false,
}
/** Shown-switch key for each value. */
export const CONTACT_SHOWN: Record<ContactTextField, keyof ContactValues> = {
  phone: 'phoneShown', email: 'emailShown', contactFormUrl: 'contactFormShown', calendarUrl: 'calendarShown',
}

// Header image (issue #289). Mirrors packages/core/src/profile-header.ts (a test keeps them in step).
export const HEADER_ALT_MAX = 300
export const HEADER_MAX_BYTES = 1_000_000
/** Header shape for the browser cropper (issue #289). Mirrors packages/core/src/profile-header.ts. */
export const HEADER_ASPECT = 3
export const HEADER_MIN_WIDTH = 600

export type ProfileField = 'jobTitle' | 'company' | 'location' | 'pronouns' | 'pronunciation' | 'timezone' | 'interests' | 'backgroundColor' | RowList
/** Row problems use keys like `wallets.2.address`. List-level problems use the list name. */
export type ProfileErrorKey = ProfileField | `${RowList}.${number}.${string}` | `contact.${ContactTextField}`
export type ProfileErrors = Partial<Record<ProfileErrorKey, string>>

export type ProfileTextField = Exclude<ProfileField, RowList>
export type ProfileValues = Record<ProfileTextField, string> & {
  clearBackgroundColor: boolean
  languages: LanguageRow[]
  socialLinks: SocialLinkRow[]
  wallets: WalletRow[]
  contact: ContactValues
  /** Sections the owner hid. Everything else shows. */
  hiddenSections: SectionId[]
}

/** Element id for a field or row key, safe for fragment links. */
export const fieldId = (key: string): string => `profile-${key.replace(/\./g, '-')}`

/** Grapheme count that works in the browser. Mirrors the server count. */
export function countGraphemes(s: string): number {
  if (typeof Intl !== 'undefined' && 'Segmenter' in Intl) {
    let n = 0
    for (const _ of new Intl.Segmenter('en', { granularity: 'grapheme' }).segment(s)) n++
    return n
  }
  return [...s].length
}

export type ProfileFormState = {
  /** Submitted values, set after a failed or successful save so the form keeps what was typed. */
  values?: ProfileValues
  errors?: ProfileErrors
  /** A problem that is not tied to one field (rate limit, repository error, expired session). */
  formError?: string
  sessionExpired?: boolean
  saved?: string
}

/** Live counts for the interests box. Matches the split used by the server. */
export function interestStats(raw: string): { count: number; tooLong: string[]; overLimit: boolean } {
  const seen = new Set<string>()
  const tooLong: string[] = []
  for (const part of raw.split(/[,\n]/)) {
    const t = part.trim()
    if (!t || seen.has(t.toLowerCase())) continue
    seen.add(t.toLowerCase())
    if ([...t].length > MAX_INTEREST_CHARS) tooLong.push(t)
  }
  return { count: seen.size, tooLong, overLimit: seen.size > MAX_INTERESTS }
}
