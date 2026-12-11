/**
 * Group parsing for CHANGELOG.md sections and changelog.d/ fragments. The web changelog page and feed
 * (apps/web/lib/changelog.ts) and the fold script (tools/changelog/fold.mjs) both use it, so they read the same files the
 * same way (issue #178). Subpath only: the barrel stays small for the apps that never read the changelog.
 */

export const CHANGELOG_GROUPS = ['Added', 'Changed', 'Fixed'] as const
export type ChangelogGroupName = (typeof CHANGELOG_GROUPS)[number]

/** One `### Added|Changed|Fixed` group: its bullet lines and their indented continuation lines, verbatim. */
export interface ChangelogGroupLines {
  name: ChangelogGroupName
  lines: string[]
}

const GROUP_HEADING = /^###\s+(.+?)\s*$/
const BULLET_OR_CONTINUATION = /^([-*]\s|\s+\S)/

/**
 * Splits the lines of one dated section or fragment into its groups, in the order written. A repeated heading gives a
 * repeated group. Lines under an unknown group and lines after any other `#` heading are dropped.
 */
export function parseChangelogGroups(lines: readonly string[]): ChangelogGroupLines[] {
  const groups: ChangelogGroupLines[] = []
  let current: ChangelogGroupLines | null = null
  for (const line of lines) {
    const heading = GROUP_HEADING.exec(line)
    if (heading) {
      const name = CHANGELOG_GROUPS.find((n) => n.toLowerCase() === heading[1]!.toLowerCase())
      current = name ? { name, lines: [] } : null
      if (current) groups.push(current)
    } else if (line.startsWith('#')) {
      current = null
    } else if (current && BULLET_OR_CONTINUATION.test(line)) {
      current.lines.push(line)
    }
  }
  return groups
}
