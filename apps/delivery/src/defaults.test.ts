import sharp from 'sharp'
import { describe, expect, it } from 'vitest'
import { defaultSvg, initialsFromName } from './defaults.js'

const STYLES = ['identicon', 'monsterid', 'wavatar', 'retro', 'robohash', 'pagan'] as const
const SEEDS = ['alice.test', 'bob.test', 'did:plc:abc123', 'a'.repeat(64)]

describe('default styles', () => {
  for (const style of STYLES) {
    it(`${style} is deterministic, seed-dependent, and valid SVG`, async () => {
      const svg = defaultSvg(style, SEEDS[0]!)
      expect(defaultSvg(style, SEEDS[0]!)).toBe(svg)
      expect(svg).toMatch(/^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 100 100">/)
      expect(svg.endsWith('</svg>')).toBe(true)
      expect(new Set(SEEDS.map((s) => defaultSvg(style, s))).size).toBe(SEEDS.length)
      const png = await sharp(Buffer.from(svg)).resize(64).png().toBuffer()
      expect(png.length).toBeGreaterThan(100)
    })
  }

  for (const style of [...STYLES, 'initials' as const]) {
    it(`${style} output matches its snapshot`, () => {
      expect(defaultSvg(style, 'alice.test', 'al')).toMatchSnapshot()
      expect(defaultSvg(style, 'did:plc:abc123', 'bo')).toMatchSnapshot()
    })
  }

  it('each style looks different for the same seed', () => {
    const all = [...STYLES, 'mp' as const].map((s) => defaultSvg(s, 'alice.test'))
    expect(new Set(all).size).toBe(all.length)
  })

  it('initials uses real initials and falls back to the silhouette', () => {
    expect(defaultSvg('initials', 'alice.test', 'al')).toContain('>AL</text>')
    const hashSeed = 'f'.repeat(64)
    expect(defaultSvg('initials', hashSeed)).toBe(defaultSvg('mp', hashSeed))
    expect(defaultSvg('initials', hashSeed, '--')).toBe(defaultSvg('mp', hashSeed))
  })
})

describe('robohash sets', () => {
  const SETS = ['set1', 'set2', 'set3'] as const

  it('set1 and an absent set draw the original robohash', () => {
    for (const seed of SEEDS) expect(defaultSvg('robohash', seed, '', 'set1')).toBe(defaultSvg('robohash', seed))
  })

  it('the set only changes robohash', () => {
    for (const style of ['identicon', 'monsterid', 'wavatar', 'retro', 'pagan', 'mp'] as const) {
      expect(defaultSvg(style, 'alice.test', '', 'set3')).toBe(defaultSvg(style, 'alice.test'))
    }
  })

  for (const set of SETS) {
    it(`${set} is deterministic, seed-dependent, and valid SVG`, async () => {
      const svg = defaultSvg('robohash', SEEDS[0]!, '', set)
      expect(defaultSvg('robohash', SEEDS[0]!, '', set)).toBe(svg)
      expect(svg).toMatch(/^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 100 100">/)
      expect(svg.endsWith('</svg>')).toBe(true)
      expect(new Set(SEEDS.map((s) => defaultSvg('robohash', s, '', set))).size).toBe(SEEDS.length)
      const png = await sharp(Buffer.from(svg)).resize(64).png().toBuffer()
      expect(png.length).toBeGreaterThan(100)
    })
  }

  for (const set of ['set2', 'set3'] as const) {
    it(`${set} output matches its snapshot`, () => {
      expect(defaultSvg('robohash', 'alice.test', '', set)).toMatchSnapshot()
      expect(defaultSvg('robohash', 'did:plc:abc123', '', set)).toMatchSnapshot()
    })
  }

  it('the three sets differ for the same seed', () => {
    const all = SETS.map((s) => defaultSvg('robohash', 'alice.test', '', s))
    expect(new Set(all).size).toBe(3)
  })
})

describe('blank and name initials', () => {
  it('blank renders a fully transparent PNG', async () => {
    const { data, info } = await sharp(Buffer.from(defaultSvg('blank', 'x'))).resize(16).png().ensureAlpha().raw().toBuffer({ resolveWithObject: true })
    expect(info.channels).toBe(4)
    for (let i = 3; i < data.length; i += 4) expect(data[i]).toBe(0)
  })

  it('initialsFromName takes the first letters of two words', () => {
    expect(initialsFromName('Ada Lovelace')).toBe('AL')
    expect(initialsFromName('ada')).toBe('A')
    expect(initialsFromName('jean-luc picard')).toBe('JL')
    expect(initialsFromName('')).toBe('')
    expect(initialsFromName(null)).toBe('')
  })
})
