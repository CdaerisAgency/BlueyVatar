import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

// Guard for #423: a page with no title of its own shows the bare root default "BlueyVatar" in the tab.
const APP = fileURLToPath(new URL('../app/', import.meta.url))

/** Pages that render nothing of their own, so they have no title to set. Paths are relative to app/. */
const NO_TITLE_NEEDED: Record<string, string> = {
  'account/data/page.tsx': 'only redirects to /account/settings/danger',
  'admin/reports/[id]/page.tsx': 'only redirects to the case page or 404s',
}

function routeFiles(dir = APP, rel = ''): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const path = rel ? `${rel}/${e.name}` : e.name
    if (e.isDirectory()) return routeFiles(`${dir}/${e.name}`, path)
    return e.name === 'page.tsx' || e.name === 'not-found.tsx' ? [path] : []
  })
}

/** True when the file sets a title: generateMetadata, a `metadata` with `title`, or the pageMetadata helper. */
function setsTitle(raw: string): boolean {
  const src = raw.replace(/\r\n/g, '\n')
  if (/export\s+(async\s+)?function\s+generateMetadata\b/.test(src)) return true
  const m = /export\s+const\s+metadata\b[^=]*=\s*([\s\S]*?)\n(?:\n|export|const|function)/.exec(src)
  return /\btitle\s*:|pageMetadata\(/.test(m?.[1] ?? '')
}

describe('page titles', () => {
  const files = routeFiles()

  it('finds the route files', () => {
    expect(files).toContain('page.tsx')
    expect(files).toContain('not-found.tsx')
    expect(files).toContain('account/page.tsx')
  })

  it.each(files.filter((f) => !(f in NO_TITLE_NEEDED)))('%s sets its own title', (file) => {
    expect(setsTitle(readFileSync(`${APP}/${file}`, 'utf8'))).toBe(true)
  })

  it('keeps the allowlist to files that exist and still set no title', () => {
    for (const file of Object.keys(NO_TITLE_NEEDED)) {
      expect(files).toContain(file)
      expect(setsTitle(readFileSync(`${APP}/${file}`, 'utf8'))).toBe(false)
    }
  })

  it('renders a title element on the error page, since error.tsx cannot export metadata', () => {
    const src = readFileSync(`${APP}/error.tsx`, 'utf8')
    expect(src).toContain('<title>{ERROR_TITLE}</title>')
    expect(src).toContain('`${COPY.error.title} | BlueyVatar`')
  })
})
