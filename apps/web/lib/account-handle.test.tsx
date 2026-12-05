import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import CopyField from '../app/account/CopyField'

const accountDir = join(__dirname, '..', 'app', 'account')

/** Every page.tsx under /account, as a path relative to it with forward slashes. */
function pages(dir = accountDir, rel = ''): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name)
    const r = rel ? `${rel}/${name}` : name
    if (statSync(full).isDirectory()) return pages(full, r)
    return name === 'page.tsx' ? [r] : []
  })
}

// The Your data page shows no account line, by the owner's decision.
const WITHOUT = new Set(['data/page.tsx'])
// Pages that show the line through their own markup instead of the shared component.
const OWN_LINE = new Set(['settings/page.tsx', 'settings/danger/page.tsx'])

describe('handle on account pages', () => {
  it('shows who is signed in on every account page except Your data', () => {
    const missing = pages().filter((p) => !WITHOUT.has(p) && !OWN_LINE.has(p) && !readFileSync(join(accountDir, p), 'utf8').includes('<SignedInAs'))
    expect(missing).toEqual([])
  })
  it('shows the handle on the sign-out and danger pages', () => {
    for (const p of OWN_LINE) expect(readFileSync(join(accountDir, p), 'utf8')).toContain('Signed in as {displayName(')
  })
})

describe('CopyField', () => {
  const html = renderToStaticMarkup(createElement(CopyField, { label: 'Key', value: 'pk_example' }))
  it('has a Copy button and a polite live region for the confirmation', () => {
    expect(html).toContain('>Copy</button>')
    expect(html).toContain('role="status"')
    expect(html).toContain('aria-live="polite"')
  })
  it('keeps the full value in a read-only field that can be selected by hand', () => {
    expect(html).toContain('readOnly')
    expect(html).toContain('value="pk_example"')
  })
})
