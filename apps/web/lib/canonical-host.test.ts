/**
 * Issue #419: on staging, some pages named staging.blueyvatar.com in their canonical link and others named the
 * production host. Prerendered pages read PUBLIC_URL during `next build`, so the build must get the same origin
 * as the running app, and every absolute site URL must come from siteUrl() in lib/site.ts.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { NextRequest } from 'next/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import robots from '../app/robots'
import { proxy } from '../proxy'
import { DEFAULT_SITE_URL, pageMetadata, siteNoindex, siteUrl, STATIC_PAGES } from './site'
import { staticSitemap } from './sitemap'

const STAGING = 'https://staging.blueyvatar.com'
const webRoot = join(__dirname, '..')
const repoRoot = join(webRoot, '..', '..')

afterEach(() => vi.unstubAllEnvs())

const hostsIn = (value: unknown): string[] => [...JSON.stringify(value).matchAll(/https?:\/\/[^/"\\]+/g)].map((m) => m[0])

describe('one site origin for canonical, Open Graph, robots, and sitemap URLs (#419)', () => {
  it('static page metadata names only the given origin', () => {
    for (const path of STATIC_PAGES) {
      const meta = pageMetadata(path, 'Title', 'Description', STAGING)
      expect(meta.alternates.canonical.startsWith(`${STAGING}/`) || meta.alternates.canonical === `${STAGING}/`).toBe(true)
      expect(new Set(hostsIn(meta))).toEqual(new Set([STAGING]))
    }
  })

  it('page metadata, robots.txt, and the static sitemap follow PUBLIC_URL', () => {
    vi.stubEnv('PUBLIC_URL', STAGING)
    expect(siteUrl()).toBe(STAGING)
    expect(new Set(hostsIn(pageMetadata('/', 'Home', 'Description')))).toEqual(new Set([STAGING]))
    expect(robots().sitemap).toBe(`${STAGING}/sitemap.xml`)
    expect(new Set(hostsIn(staticSitemap(siteUrl())).filter((h) => !h.includes('sitemaps.org')))).toEqual(new Set([STAGING]))
  })

  it('production keeps the default origin when PUBLIC_URL is unset or empty', () => {
    vi.stubEnv('PUBLIC_URL', '')
    expect(siteUrl()).toBe(DEFAULT_SITE_URL)
    expect(pageMetadata('/pricing', 'Pricing', 'd').alternates.canonical).toBe(`${DEFAULT_SITE_URL}/pricing`)
  })
})

/** Source files of the web app, tests and generated files left out. */
function sourceFiles(dir: string): string[] {
  const out: string[] = []
  for (const name of readdirSync(dir)) {
    const full = join(dir, name)
    if (statSync(full).isDirectory()) {
      if (name !== 'node_modules' && !name.startsWith('.') && name !== 'testing') out.push(...sourceFiles(full))
    } else if (/\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) && !/\.generated\.ts$/.test(name)) {
      out.push(full)
    }
  }
  return out
}

describe('absolute site URLs come only from lib/site.ts (#419)', () => {
  // Files that build canonical links, Open Graph URLs, sitemaps, robots rules, or feeds.
  const SEO_MARKERS = /\bcanonical\b|\bopenGraph\b|\bmetadataBase\b|<loc>|\bsitemap\b|<link>|og:url/
  const files = ['app', 'components', 'lib'].flatMap((d) => sourceFiles(join(webRoot, d))).filter((f) => !f.endsWith(join('lib', 'site.ts')))
  const seoFiles = files.filter((f) => SEO_MARKERS.test(readFileSync(f, 'utf8')))

  it('finds the files that build SEO URLs', () => {
    const names = seoFiles.map((f) => relative(webRoot, f).replace(/\\/g, '/'))
    expect(names).toEqual(expect.arrayContaining(['app/layout.tsx', 'app/robots.ts', 'app/p/[handle]/page.tsx', 'lib/seo.ts']))
  })

  it('no SEO file reads PUBLIC_URL or names the production host itself', () => {
    const offenders = seoFiles
      .filter((f) => {
        const src = readFileSync(f, 'utf8')
        return /process\.env\.PUBLIC_URL|process\.env\[['"]PUBLIC_URL['"]\]/.test(src) || src.includes(DEFAULT_SITE_URL)
      })
      .map((f) => relative(webRoot, f))
    expect(offenders).toEqual([])
  })

  it('every page that sets its own canonical link builds it from lib/site', () => {
    const pages = sourceFiles(join(webRoot, 'app')).filter((f) => /[\\/](page|layout)\.tsx$/.test(f))
    const offenders = pages
      .filter((f) => /\bcanonical\b|\bmetadataBase\b|\bpageMetadata\(/.test(readFileSync(f, 'utf8')))
      .filter((f) => !/from ['"](\.\.\/)+lib\/site['"]/.test(readFileSync(f, 'utf8')))
      .map((f) => relative(webRoot, f))
    expect(offenders).toEqual([])
  })
})

describe('the build gets the same origin as the running app (#419)', () => {
  const read = (p: string) => readFileSync(join(repoRoot, p), 'utf8').replace(/\r\n/g, '\n')

  it('the Dockerfile takes PUBLIC_URL as a build arg in the build stage, before the build runs', () => {
    const dockerfile = read('Dockerfile')
    const stages = dockerfile.split(/^FROM /m)
    const buildCmd = /pnpm (-r )?build\b/
    const build = stages.find((s) => buildCmd.test(s))
    expect(build).toBeDefined()
    expect(build!.indexOf('ARG PUBLIC_URL')).toBeGreaterThan(-1)
    expect(build!.indexOf('ARG PUBLIC_URL')).toBeLessThan(build!.search(buildCmd))
    // Build stage only: the runtime image reads the Fly secret.
    expect(stages[stages.length - 1]).not.toMatch(/PUBLIC_URL/)
  })

  // deploy.yml calls deploy-fly.yml once per environment; the flyctl commands live there.
  it('.github/workflows/deploy-fly.yml: staging web passes the staging origin and noindex; production web passes neither', () => {
    const webDeploys = read('.github/workflows/deploy-fly.yml').split('\n').filter((l) => /deploy\b.*--config fly\/web\.toml/.test(l))
    const staging = webDeploys.filter((l) => l.includes('--app blueyvatar-web-staging'))
    const production = webDeploys.filter((l) => !l.includes('--app '))
    expect(staging).toHaveLength(1)
    expect(production).toHaveLength(1)
    expect(staging[0]).toContain(`--build-arg PUBLIC_URL=${STAGING}`)
    expect(staging[0]).toContain('--env SITE_NOINDEX=true')
    expect(production[0]).not.toMatch(/PUBLIC_URL|SITE_NOINDEX/)
  })
})

describe('staging is kept out of search results (#419)', () => {
  it('SITE_NOINDEX is on only when it is exactly true', () => {
    expect(siteNoindex(undefined)).toBe(false)
    expect(siteNoindex('')).toBe(false)
    expect(siteNoindex('1')).toBe(false)
    expect(siteNoindex('true')).toBe(true)
  })

  it('the proxy adds X-Robots-Tag: noindex to every response only when SITE_NOINDEX=true', async () => {
    const page = () => proxy(new NextRequest('http://localhost:3000/docs'))
    const api = () => proxy(new NextRequest('http://localhost:3000/api/health'))
    expect((await page()).headers.get('x-robots-tag')).toBeNull()
    vi.stubEnv('SITE_NOINDEX', 'true')
    expect((await page()).headers.get('x-robots-tag')).toBe('noindex')
    expect((await api()).headers.get('x-robots-tag')).toBe('noindex')
  })
})
