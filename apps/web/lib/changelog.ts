/** Parser and Atom feed for CHANGELOG.md and the changelog.d/ fragments at the repo root (issue #178). */
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { parseChangelogGroups, type ChangelogGroupName } from '@blueyvatar/core/changelog'
import { absoluteUrl } from './site'
import { escapeMarkup } from './escape'

interface ChangelogGroup {
  name: ChangelogGroupName
  items: string[]
}
export interface ChangelogEntry {
  /** ISO date, YYYY-MM-DD. Also the anchor id. */
  date: string
  groups: ChangelogGroup[]
}

/** Reads CHANGELOG.md. Next builds from apps/web and tests run there too, so both the repo root and the app folder are tried. Throws when neither exists. */
export function readChangelogFile(cwd: string = process.cwd()): string {
  for (const p of [join(cwd, '../../CHANGELOG.md'), join(cwd, 'CHANGELOG.md')]) {
    try {
      return readFileSync(p, 'utf8')
    } catch {
      // try the next location
    }
  }
  throw new Error('CHANGELOG.md not found at the repo root or in apps/web')
}

/** Reads changelog.d/YYYY-MM-DD-*.md (README.md and other names are ignored), sorted by name. Same locations as the file. */
export function readChangelogFragments(cwd: string = process.cwd()): { date: string; md: string }[] {
  for (const dir of [join(cwd, '../../changelog.d'), join(cwd, 'changelog.d')]) {
    try {
      return readdirSync(dir)
        .filter((f) => /^\d{4}-\d{2}-\d{2}-.+\.md$/.test(f))
        .sort()
        .map((f) => ({ date: f.slice(0, 10), md: readFileSync(join(dir, f), 'utf8') }))
    } catch {
      // try the next location
    }
  }
  return []
}

const DATE_HEADING = /^##\s+(\d{4}-\d{2}-\d{2})\s*$/
const ITEM = /^[-*]\s+(.+?)\s*$/

/** Text of each bullet line, without its marker. Continuation lines are left out: the page and feed never showed them. */
function bulletTexts(lines: readonly string[]): string[] {
  const items: string[] = []
  for (const line of lines) {
    const it = ITEM.exec(line)
    if (it) items.push(it[1]!)
  }
  return items
}

/** One dated section as an entry, or null when no group has an item. */
function entryFrom(date: string, lines: readonly string[]): ChangelogEntry | null {
  const groups = parseChangelogGroups(lines).map((g) => ({ name: g.name, items: bulletTexts(g.lines) }))
  return groups.some((g) => g.items.length > 0) ? { date, groups } : null
}

/** Parses dated `##` entries with `###` Added/Changed/Fixed groups and `-` items. Newest first as written; unknown groups and stray lines are ignored. */
export function parseChangelog(md: string): ChangelogEntry[] {
  const sections: { date: string; lines: string[] }[] = []
  let lines: string[] | null = null
  for (const line of md.split(/\r?\n/)) {
    const d = DATE_HEADING.exec(line)
    if (d) {
      lines = []
      sections.push({ date: d[1]!, lines })
    } else if (/^##\s/.test(line)) {
      lines = null
    } else {
      lines?.push(line)
    }
  }
  return sections.flatMap((s) => entryFrom(s.date, s.lines) ?? [])
}

/** Merges fragments into parsed entries: items join the section for the fragment's date (created in date order, newest first) under the matching group. */
export function mergeFragments(entries: ChangelogEntry[], fragments: { date: string; md: string }[]): ChangelogEntry[] {
  const out: ChangelogEntry[] = entries.map((e) => ({ date: e.date, groups: e.groups.map((g) => ({ ...g, items: [...g.items] })) }))
  for (const f of fragments) {
    const part = entryFrom(f.date, f.md.split(/\r?\n/))
    if (part) {
      let entry = out.find((e) => e.date === part.date)
      if (!entry) {
        entry = { date: part.date, groups: [] }
        const at = out.findIndex((e) => e.date < part.date)
        out.splice(at === -1 ? out.length : at, 0, entry)
      }
      for (const g of part.groups) {
        const into = entry.groups.find((x) => x.name === g.name)
        if (into) into.items.push(...g.items)
        else entry.groups.push({ name: g.name, items: [...g.items] })
      }
    }
  }
  return out
}

/** CHANGELOG.md plus fragments, ready to render. */
export function loadChangelog(cwd: string = process.cwd()): ChangelogEntry[] {
  return mergeFragments(parseChangelog(readChangelogFile(cwd)), readChangelogFragments(cwd))
}

export const changelogAnchor = (e: ChangelogEntry): string => e.date

/** Splits an item into text and `code` runs. */
export function inlineParts(text: string): { code: boolean; text: string }[] {
  return text
    .split(/(`[^`]+`)/)
    .filter(Boolean)
    .map((t) => (t.startsWith('`') && t.endsWith('`') && t.length > 2 ? { code: true, text: t.slice(1, -1) } : { code: false, text: t }))
}

const EMAIL = /([\w.+-]+)@([\w-]+(?:\.[\w-]+)+)/g

/**
 * Splits text into plain runs and email addresses. Cloudflare's email obfuscation rewrites any address it finds in
 * served HTML into a "[email protected]" link, which no longer matches what React renders and logs hydration error
 * #418 in the browser. The page renders each address with its "@" in its own element, so the proxy finds none.
 */
export function emailParts(text: string): { email: { local: string; domain: string } | null; text: string }[] {
  const out: { email: { local: string; domain: string } | null; text: string }[] = []
  let last = 0
  for (const m of text.matchAll(EMAIL)) {
    if (m.index > last) out.push({ email: null, text: text.slice(last, m.index) })
    out.push({ email: { local: m[1]!, domain: m[2]! }, text: m[0] })
    last = m.index + m[0].length
  }
  if (last < text.length) out.push({ email: null, text: text.slice(last) })
  return out
}

const plain = (text: string): string => text.replace(/`([^`]+)`/g, '$1')

function entryHtml(e: ChangelogEntry): string {
  return e.groups
    .filter((g) => g.items.length > 0)
    .map((g) => `<h3>${escapeMarkup(g.name)}</h3><ul>${g.items.map((i) => `<li>${escapeMarkup(plain(i))}</li>`).join('')}</ul>`)
    .join('')
}

/** Atom feed of the entries, one per date. Dates are UTC midnight, so the output is stable. */
export function changelogFeed(entries: ChangelogEntry[], base: string): string {
  const page = absoluteUrl('/changelog', base)
  const stamp = (d: string): string => `${d}T00:00:00Z`
  const updated = entries.length > 0 ? stamp(entries.map((e) => e.date).sort().at(-1)!) : '1970-01-01T00:00:00Z'
  const items = entries
    .map((e) => {
      const url = `${page}#${changelogAnchor(e)}`
      return `<entry><id>${escapeMarkup(url)}</id><title>${escapeMarkup(`Changes for ${e.date}`)}</title><link rel="alternate" type="text/html" href="${escapeMarkup(url)}"/><updated>${stamp(e.date)}</updated><content type="html">${escapeMarkup(entryHtml(e))}</content></entry>`
    })
    .join('')
  return `<?xml version="1.0" encoding="UTF-8"?><feed xmlns="http://www.w3.org/2005/Atom"><id>${escapeMarkup(page)}</id><title>BlueyVatar changelog</title><link rel="self" type="application/atom+xml" href="${escapeMarkup(absoluteUrl('/changelog/feed.xml', base))}"/><link rel="alternate" type="text/html" href="${escapeMarkup(page)}"/><updated>${updated}</updated>${items}</feed>`
}
