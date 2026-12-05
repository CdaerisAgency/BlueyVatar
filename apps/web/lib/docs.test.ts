import { readFileSync, readdirSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { docPage, docPages } from './docs'
// @ts-expect-error plain ESM script without types
import { render } from '../scripts/build-docs.mjs'

const ERR_CODES = ['invalid_identifier', 'invalid_ttl', 'rate_limited', 'upstream_error', 'signature_expired']

describe('rendered docs', () => {
  it('has a page for every docs/api markdown file', () => {
    const files = readdirSync(new URL('../../../docs/api/', import.meta.url)).filter((f) => /-v\d+\.md$/.test(f))
    expect(docPages().filter((p) => p.group === 'api')).toHaveLength(files.length)
    expect(docPage('')?.title).toBe('API reference')
    for (const slug of ['errors', 'examples', 'hashing', 'json-mode', 'format-quality', 'cache-ttl', 'gravatar-differences']) {
      expect(docPage(slug), slug).toBeDefined()
    }
  })

  it('has a guide for every docs/integrations markdown file, with the required embed advice', () => {
    const files = readdirSync(new URL('../../../docs/integrations/', import.meta.url)).filter((f) => /-v\d+\.md$/.test(f))
    const guides = docPages().filter((p) => p.group === 'integrations' && p.slug.startsWith('integrations-'))
    expect(guides.map((g) => g.slug).sort()).toEqual(['discourse', 'forgejo', 'ghost', 'gitea', 'gitlab', 'html', 'redmine', 'wordpress'].map((n) => 'integrations-' + n))
    expect(guides).toHaveLength(files.length)
    for (const slug of ['integrations-html', 'integrations-ghost']) {
      const html = docPage(slug)!.html
      expect(html, slug).toContain('referrerpolicy')
      expect(html, slug).toContain('d=identicon')
    }
    expect(docPage('integrations-html')!.html).toContain('SHA-256')
    expect(docPage('integrations-html')!.html).toContain('href="/docs/hashing"')
    expect(docPage('')!.html).not.toContain('integrations-')
  })

  it('renders the profile card and oEmbed guide from docs/ under Integration guides', () => {
    const files = readdirSync(new URL('../../../docs/', import.meta.url)).filter((f) => /^profile-card-embed-v\d+\.md$/.test(f))
    expect(files).toHaveLength(1)
    const page = docPage('profile-card-embed')!
    expect(page.group).toBe('integrations')
    expect(page.title).toBe('Profile card embed and oEmbed')
    expect(page.headings.map((h) => h.id)).toEqual(['embed-a-card', 'who-may-embed-it', 'oembed', 'framing'])
    expect(page.html).toContain('/p/{handle}.card')
  })

  it('rewrites cross-page .md links to /docs routes', () => {
    for (const p of docPages()) expect(p.html, p.slug).not.toMatch(/href="[^"]*-v\d+\.md/)
    expect(docPage('')!.html).toContain('href="/docs/errors"')
  })

  it('gives error codes anchors that errors.ts links to', () => {
    const html = docPage('errors')!.html
    for (const c of ERR_CODES) expect(html).toContain(`id="${c}"`)
  })

  it('gives headings unique anchors and lists h2s for the sidebar', () => {
    for (const p of docPages()) {
      const ids = [...p.html.matchAll(/<h[1-3] id="([^"]+)"/g)].map((m) => m[1])
      expect(new Set(ids).size, p.slug).toBe(ids.length)
      expect(p.headings.every((h) => ids.includes(h.id))).toBe(true)
    }
  })

  it('ships curl, JavaScript, and img examples with no-referrer', () => {
    const html = docPage('examples')!.html
    expect(html).toContain('curl')
    expect(html).toContain('fetch(')
    expect(html).toContain('referrerpolicy=&quot;no-referrer&quot;')
  })

  it('wraps tables so they scroll at phone width', () => {
    expect(docPage('errors')!.html).toContain('class="docs-table"')
  })

  it('numbers repeated headings', () => {
    const { html } = render('x', '## A\n\n## A\n')
    expect(html).toContain('id="a"')
    expect(html).toContain('id="a-1"')
  })

  it('keeps the generated module out of runtime file reads', () => {
    for (const f of ['../components/DocsView.tsx', '../app/docs/page.tsx', '../app/docs/[slug]/page.tsx', './docs.ts']) {
      expect(readFileSync(new URL(f, import.meta.url), 'utf8')).not.toMatch(/node:fs|readFile/)
    }
  })
})
