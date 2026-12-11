import type { CropParams, IndexedLinkRecord, Rating, SubjectLabel } from '@blueyvatar/core'

/** Visibility rules a user sets for viewers (spec section 10.2). */
export interface Visibility {
  keyedOnly: boolean
  domainAllowlist: string[]
  hiddenProfile: boolean
  /** Opt out of email-hash lookup (spec section 13, item 6). */
  emailLookupOptOut: boolean
}

export const PUBLIC_VISIBILITY: Visibility = {
  keyedOnly: false, domainAllowlist: [], hiddenProfile: false, emailLookupOptOut: false,
}

export interface IndexedImage {
  rkey: string
  cid: string
  mimeType: string
  rating: Rating
  isDefault: boolean
  /** `avatar` when absent. Only `avatar` images take part in avatar resolution. */
  purpose?: string
  caption?: string | null
  sort?: number | null
  /** Square region to show, from the record's `crop` field. Null or absent means the center crop. */
  crop?: CropParams | null
  createdAt: string
}

/** A claim the service has attested (spec section 8). Hidden ones stay in profile JSON and are skipped by hovercards. */
export interface VerifiedAccount {
  platform: string
  uri: string
  verifiedAt: string
  hidden: boolean
}

/** One exact account to look for: the claim's platform and its canonical uri. `ci` makes the uri comparison case-insensitive. */
export interface AccountQuery {
  platform: string
  uri: string
  ci: boolean
}

/** A claim found by account, before the route checks the profile's own rules. */
export interface VerifiedAccountMatch {
  did: string
  platform: string
  uri: string
}

/** What the indexer maintains in Postgres. */
export interface IndexStore {
  /** Takes a SHA256 (64 hex) or MD5 (32 hex) email hash. Unlinked and opted-out hashes both return null. */
  didForEmailHash(hash: string): Promise<string | null>
  /** Avatar images only. Gallery images never come back here. */
  serviceImages(did: string): Promise<IndexedImage[]>
  /** Gallery images in display order: by sort (unset last), then newest first. */
  galleryImages(did: string): Promise<IndexedImage[]>
  visibility(did: string): Promise<Visibility>
  /** False when the repo is taken down, suspended, or deactivated. */
  isRepoActive(did: string): Promise<boolean>
  /** The crop saved on the record that holds this blob, or null for the center crop. */
  imageCrop(did: string, cid: string): Promise<CropParams | null>
  /** Images removed from delivery after a report, keyed by blob CID. */
  isBlocked(did: string, cid: string): Promise<boolean>
  blockedAmong(did: string, cids: string[]): Promise<Set<string>>
  /** Active enforced labels (not expired) on the DID and on its records, from the configured labelers. Issue #207. */
  labelsFor(did: string): Promise<SubjectLabel[]>
  /** Claims whose latest attestation is verified and still matches the claim's uri, oldest first. */
  verifiedAccounts(did: string): Promise<VerifiedAccount[]>
  /**
   * Attested, non-hidden claims that equal one of `queries` exactly (no prefix or substring
   * matching), ordered by DID then record key, `limit` rows after skipping `offset`. The same
   * attestation rule as verifiedAccounts. Profile-level rules (hidden profile, hidden sections,
   * visibility) are the caller's job.
   */
  searchVerifiedAccounts(queries: AccountQuery[], limit: number, offset: number): Promise<VerifiedAccountMatch[]>
  /** Indexed app.bsky.actor.link records of a repo, for resolving the profile's links strongRefs. */
  profileLinks(did: string): Promise<IndexedLinkRecord[]>
  /** True when the DID has a Plus subscription that entitles Plus at `now` (active, trialing, or past due inside the grace period). Manual PLUS_DIDS grants are checked separately. */
  hasPlusSubscription(did: string, now: Date): Promise<boolean>
}

export class MemoryIndexStore implements IndexStore {
  emails = new Map<string, string>()
  /** MD5 to SHA256 for linked emails, as email_links.email_md5 does in Postgres. */
  md5s = new Map<string, string>()
  images = new Map<string, IndexedImage[]>()
  rules = new Map<string, Visibility>()
  inactive = new Set<string>()
  blocked = new Set<string>()
  accounts = new Map<string, VerifiedAccount[]>()
  labels = new Map<string, SubjectLabel[]>()
  linkRecords = new Map<string, IndexedLinkRecord[]>()
  /** DIDs with an entitling Plus subscription. */
  plusSubscribers = new Set<string>()
  async didForEmailHash(hash: string) {
    const did = this.emails.get(hash.length === 32 ? (this.md5s.get(hash) ?? '') : hash) ?? null
    if (did && (await this.visibility(did)).emailLookupOptOut) return null
    return did
  }
  async serviceImages(did: string) { return (this.images.get(did) ?? []).filter((i) => (i.purpose ?? 'avatar') === 'avatar') }
  async galleryImages(did: string) { return orderGallery((this.images.get(did) ?? []).filter((i) => i.purpose === 'gallery')) }
  async imageCrop(did: string, cid: string) { return (this.images.get(did) ?? []).find((i) => i.cid === cid && i.crop)?.crop ?? null }
  async visibility(did: string) { return this.rules.get(did) ?? PUBLIC_VISIBILITY }
  async isRepoActive(did: string) { return !this.inactive.has(did) }
  async isBlocked(did: string, cid: string) { return this.blocked.has(`${did}/${cid}`) }
  async blockedAmong(did: string, cids: string[]) {
    return new Set(cids.filter((cid) => this.blocked.has(`${did}/${cid}`)))
  }
  async labelsFor(did: string) { return this.labels.get(did) ?? [] }
  async verifiedAccounts(did: string) { return this.accounts.get(did) ?? [] }
  async searchVerifiedAccounts(queries: AccountQuery[], limit: number, offset: number): Promise<VerifiedAccountMatch[]> {
    const out: VerifiedAccountMatch[] = []
    for (const [did, list] of [...this.accounts].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
      for (const a of list) {
        if (a.hidden) continue
        if (queries.some((q) => q.platform === a.platform && (q.ci ? q.uri.toLowerCase() === a.uri.toLowerCase() : q.uri === a.uri))) out.push({ did, platform: a.platform, uri: a.uri })
      }
    }
    return out.slice(offset, offset + limit)
  }
  async profileLinks(did: string) { return this.linkRecords.get(did) ?? [] }
  async hasPlusSubscription(did: string) { return this.plusSubscribers.has(did) }
}

/** Gallery order: lowest sort first, images without a sort after those, ties newest first. */
export function orderGallery(images: IndexedImage[]): IndexedImage[] {
  const key = (i: IndexedImage) => i.sort ?? Infinity
  return [...images].sort((a, b) => (key(a) === key(b) ? b.createdAt.localeCompare(a.createdAt) : key(a) < key(b) ? -1 : 1))
}
