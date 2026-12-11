// Checks that every hand-copied list of default-image styles matches packages/core/src/params.ts.
// Run from the repository root: node --test integrations/style-parity.test.mjs

import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import assert from 'node:assert/strict'

const root = new URL('../', import.meta.url)
const read = (path) => readFileSync(new URL(path, root), 'utf8').replace(/\r\n/g, '\n')

const quoted = (text) => [...text.matchAll(/'([^']+)'|"([^"]+)"/g)].map((m) => m[1] ?? m[2])

const sources = {
  'packages/core/src/params.ts': {
    extract: (t) => quoted(/DEFAULT_STYLES = \[([^\]]*)\]/.exec(t)[1]),
  },
  'packages/avatar/src/index.ts': {
    extract: (t) => quoted(/const STYLES: readonly string\[\] = \[([^\]]*)\]/.exec(t)[1]),
  },
  'integrations/wordpress/includes/url.php': {
    extract: (t) => quoted(/BLUEYVATAR_STYLES\s*=\s*array\(([^)]*)\)/.exec(t)[1]),
  },
  'integrations/phpbb/core/url_builder.php': {
    extract: (t) => quoted(/const STYLES = \[([^\]]*)\]/.exec(t)[1]),
  },
  'integrations/flarum/src/UrlBuilder.php': {
    extract: (t) => quoted(/public const STYLES = \[([^\]]*)\]/.exec(t)[1]),
  },
  'integrations/flarum/js/src/admin/extend.ts': {
    extract: (t) => [.../options:\s*\{([\s\S]*?)\}/.exec(t)[1].matchAll(/^\s*'?([A-Za-z0-9]+)'?\s*:/gm)].map((m) => m[1]),
  },
  'integrations/nodebb/lib/url.js': {
    extract: (t) => quoted(/const STYLES = \[([^\]]*)\]/.exec(t)[1]),
  },
  'integrations/nodebb/templates/admin/plugins/blueyvatar.tpl': {
    extract: (t) => [...t.matchAll(/<option value="([^"]+)"/g)].map((m) => m[1]),
  },
  'integrations/discourse/config/settings.yml': {
    extract: (t) => {
      const after = t.slice(t.indexOf('blueyvatar_default_image:'))
      const choices = /choices:([\s\S]*?)(?:\n {2}\S|$)/.exec(after)[1]
      return [...choices.matchAll(/^\s+- "?([A-Za-z0-9]+)"?\s*$/gm)].map((m) => m[1])
    },
    // Discourse omits "initials". The reason is not recorded in the repository (Unknown).
    omits: ['initials'],
  },
  'integrations/discourse/lib/discourse_blueyvatar/url_rewriter.rb': {
    extract: (t) => /DEFAULT_IMAGES = %w\[([^\]]*)\]/.exec(t)[1].trim().split(/\s+/),
    // Same omission as settings.yml. The reason is not recorded in the repository (Unknown).
    omits: ['initials'],
  },
  'integrations/sdk-kotlin/src/main/kotlin/com/blueyvatar/avatar/BlueyVatar.kt': {
    extract: (t) => quoted(/enum class DefaultStyle\(public val value: String\) \{([\s\S]*?)\n\}/.exec(t)[1]),
  },
  'integrations/sdk-swift/Sources/BlueyVatar/BlueyVatar.swift': {
    extract: (t) => {
      const body = /enum DefaultStyle: String, CaseIterable \{([\s\S]*?)\n\}/.exec(t)[1]
      const notFound = /notFound\s*=\s*"([^"]+)"/.exec(body)[1]
      const names = /\n\s*case\s+([A-Za-z0-9, ]+)(?:\n|$)/.exec(body)[1].split(',').map((s) => s.trim())
      return [notFound, ...names]
    },
  },
}

const DEFAULT_STYLES = sources['packages/core/src/params.ts'].extract(read('packages/core/src/params.ts'))

test('the canonical DEFAULT_STYLES list has ten styles', () => {
  assert.equal(DEFAULT_STYLES.length, 10)
})

for (const [path, { extract, omits = [] }] of Object.entries(sources)) {
  test(`${path} lists the same styles as DEFAULT_STYLES`, () => {
    const found = extract(read(path)).slice().sort()
    const expected = DEFAULT_STYLES.filter((s) => !omits.includes(s)).slice().sort()
    assert.deepEqual(found, expected)
  })
}
