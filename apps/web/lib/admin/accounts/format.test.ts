import { describe, expect, it } from 'vitest'
import { deviceLabel, handleLabel, hostList, lastSeenLabel, onOff, repoLabel } from './format'

describe('account formatting', () => {
  it('shows the handle with @, or says none is on record', () => {
    expect(handleLabel('alice.example')).toBe('@alice.example')
    expect(handleLabel(null)).toBe('No handle on record')
  })
  it('labels indexed and missing repos', () => {
    expect(repoLabel(null)).toBe('Not indexed')
    expect(repoLabel({ active: true, status: null })).toBe('Active')
    expect(repoLabel({ active: false, status: 'takendown' })).toBe('Inactive (takendown)')
  })
  it('says web session activity is unknown when none is retained', () => {
    expect(lastSeenLabel(null)).toBe('None retained')
    expect(lastSeenLabel(new Date('2026-12-29T14:05:00Z'))).toBe('2026-12-29 14:05 UTC')
  })
  it('keeps unknown toggles unknown', () => {
    expect(onOff(null)).toBe('Unknown')
    expect(onOff(false)).toBe('Off')
  })
  it('falls back for missing device and domain lists', () => {
    expect(deviceLabel('')).toBe('Unknown device')
    expect(deviceLabel('Firefox on Linux')).toBe('Firefox on Linux')
    expect(hostList([])).toBe('None')
    expect(hostList(['a.example', 'b.example'])).toBe('a.example, b.example')
  })
})
