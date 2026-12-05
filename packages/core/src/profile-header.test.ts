import { describe, expect, it } from 'vitest'
import { HEADER_FILE_RE, HEADER_WIDTHS, headerFile, headerImagePath, parseHeaderFile, profileHeader, snapHeaderWidth } from './profile-header.js'
import { verifyImageSig } from './sign.js'

describe('header file names', () => {
  it('snaps to the 500, 1000, 1500 ladder', () => {
    expect(HEADER_WIDTHS).toEqual([500, 1000, 1500])
    expect([1, 500, 501, 1000, 1200, 1500, 4000].map(snapHeaderWidth)).toEqual([500, 500, 1000, 1000, 1500, 1500, 1500])
  })
  it('names the canonical file', () => {
    expect(headerFile(1500, 'webp')).toBe('h1500.webp')
    expect(headerFile(1500, 'webp', 60)).toBe('h1500-q60.webp')
    expect(headerFile(900, 'jpeg', 85)).toBe('h1000.jpeg')
    expect(headerFile(500, 'png', 60)).toBe('h500.png')
  })
  it('parses only header names, never a square one', () => {
    expect(parseHeaderFile('h1500-q60.webp')).toEqual({ width: 1500, quality: 60, format: 'webp' })
    for (const bad of ['1500.webp', 'h15.webp', 'h1500.gif', 'h1500.webp/x', 'H1500.webp']) expect(HEADER_FILE_RE.test(bad), bad).toBe(false)
  })
  it('signs the file name so the width cannot be edited', () => {
    const path = headerImagePath('secret', 'did:plc:a', 'bafkreiabcdefghij', 1500, 'webp')
    const [, , , , sig, file] = path.split('/')
    expect(file).toBe('h1500.webp')
    expect(verifyImageSig('secret', 'did:plc:a', 'bafkreiabcdefghij', 'h1500.webp', sig!)).toBe('')
    expect(verifyImageSig('secret', 'did:plc:a', 'bafkreiabcdefghij', 'h500.webp', sig!)).toBeNull()
  })
})

describe('profileHeader', () => {
  const rec = (h: object) => ({ headerImage: { image: { $type: 'blob', ref: { $link: 'bafkreiabcdefghij' }, mimeType: 'image/jpeg', size: 1 }, alt: ' A view ', ...h } })
  it('reads the blob, alt, rating, and a permitted text color', () => {
    expect(profileHeader(rec({ textColor: '#ffffff' }))).toEqual({ cid: 'bafkreiabcdefghij', alt: 'A view', rating: 'g', textColor: '#ffffff' })
    expect(profileHeader(rec({ labels: { values: [{ val: 'nudity' }] } }))?.rating).toBe('pg')
    expect(profileHeader(rec({ textColor: '#123456' }))?.textColor).toBeNull()
  })
  it('returns null for a missing or malformed header', () => {
    expect(profileHeader(null)).toBeNull()
    expect(profileHeader({})).toBeNull()
    expect(profileHeader({ headerImage: { alt: 'x' } })).toBeNull()
    expect(profileHeader({ headerImage: { image: { ref: { $link: '../etc' } } } })).toBeNull()
  })
})
