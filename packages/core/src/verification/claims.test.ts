import { describe, expect, it } from 'vitest'
import { mastodonUri, normalizeClaim, parseMastodonUri } from './claims.js'

describe('normalizeClaim', () => {
  it('reads a username from a profile URL', () => {
    expect(normalizeClaim('github', 'https://github.com/alice')).toEqual({ ok: true, value: { platform: 'github', uri: 'https://github.com/alice' } })
  })

  it('rejects malformed percent-encoding in a profile URL instead of throwing', () => {
    expect(() => normalizeClaim('github', 'https://github.com/%E0%A4%A')).not.toThrow()
    expect(normalizeClaim('github', 'https://github.com/%E0%A4%A').ok).toBe(false)
  })

  it('refuses a Bluesky DID that is not the strict did:plc or did:web form', () => {
    expect(normalizeClaim('bluesky', 'did:plc:x').ok).toBe(false)
    expect(normalizeClaim('bluesky', 'did:plc:' + 'a'.repeat(24)).ok).toBe(true)
    expect(normalizeClaim('bluesky', 'did:web:example.com').ok).toBe(true)
  })

  it.each([
    ['github', 'Alice', 'https://github.com/Alice'],
    ['github', 'https://github.com/alice/', 'https://github.com/alice'],
    ['github', '@alice', 'https://github.com/alice'],
    ['instagram', 'https://www.instagram.com/Carol.Smith', 'https://www.instagram.com/carol.smith'],
    ['x', 'https://twitter.com/Bob', 'https://x.com/bob'],
    ['x', '@Bob_1', 'https://x.com/bob_1'],
    ['mastodon', '@Dan@Mastodon.Social', 'https://mastodon.social/@dan'],
    ['mastodon', 'https://mastodon.social/@dan', 'https://mastodon.social/@dan'],
    ['domain', 'https://Example.com/some/path', 'https://example.com'],
    ['website', 'example.com/page#section', 'https://example.com/page'],
    ['tiktok', '@some.user', 'https://www.tiktok.com/@some.user'],
    ['threads', 'https://www.threads.net/@Eve', 'https://www.threads.com/@eve'],
    ['twitch', 'https://www.twitch.tv/Frank_Dev', 'https://www.twitch.tv/frank_dev'],
    ['youtube', `https://www.youtube.com/channel/UC${'a'.repeat(22)}`, `https://www.youtube.com/channel/UC${'a'.repeat(22)}`],
    ['bluesky', 'https://bsky.app/profile/Alice.bsky.social', 'https://bsky.app/profile/alice.bsky.social'],
    ['bluesky', '@Alice.bsky.social', 'https://bsky.app/profile/alice.bsky.social'],
  ])('normalizes %s %s', (platform, input, uri) => {
    expect(normalizeClaim(platform, input)).toEqual({ ok: true, value: { platform, uri } })
  })

  it.each([
    ['github', 'bad--name'],
    ['github', 'https://gitlab.com/alice'],
    ['x', 'https://x.com/a_very_long_name_123'],
    ['mastodon', '@dan@localhost'],
    ['mastodon', 'dan@127.0.0.1'],
    ['domain', 'localhost'],
    ['domain', 'http://10.0.0.1/'],
    ['website', 'http://example.com'],
    ['website', 'https://example.com:8443'],
    ['youtube', '@SomeHandle'],
    ['tiktok', 'a'],
  ])('refuses %s %s', (platform, input) => {
    expect(normalizeClaim(platform, input).ok).toBe(false)
  })

  it('refuses a platform outside the list', () => {
    expect(normalizeClaim('myspace', 'alice').ok).toBe(false)
  })

  it('refuses an empty input and one over 300 characters', () => {
    expect(normalizeClaim('github', '   ').ok).toBe(false)
    expect(normalizeClaim('website', 'a'.repeat(301)).ok).toBe(false)
  })
})

describe('mastodon uri', () => {
  it('round-trips through parseMastodonUri, lower-cased', () => {
    const uri = mastodonUri('Mastodon.Social', 'Dan')
    expect(uri).toBe('https://mastodon.social/@dan')
    expect(parseMastodonUri(uri)).toEqual({ instance: 'mastodon.social', user: 'dan' })
  })

  it('does not read a status URL as an account', () => {
    expect(parseMastodonUri('https://mastodon.social/@dan/123')).toBeNull()
  })
})
