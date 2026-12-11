// Generates integrations/sdk-test-vectors.json from the built TypeScript package.
// The Swift and Kotlin SDK tests read that file, so all three stay in sync.
//
//   pnpm --filter @blueyvatar/avatar build
//   node integrations/generate-sdk-test-vectors.mjs integrations/sdk-test-vectors.json
//
// With no argument the JSON goes to stdout. Cases that expect an error record the TypeError message.
import { writeFileSync } from 'node:fs'
import { avatarUrl, emailHash, profileUrl } from '../packages/avatar/dist/index.js'

const ADA = 'b5fc85e55755f9e0d030a10ab4429b6b2944855f9a0d60077fe832becbc41d72'
const MD5 = '5e2dd0c0a37cbf0e1f0fcb3a8c6b9a11'

const emails = [
  'ada@example.com',
  '',
  '  Ada@Example.COM \n',
  'a@b.co',
  'MiXeD@Case.Org',
  'ünï@example.com',
  ' ada@example.com　',
  'İstanbul@example.com',
  'ada+tag@example.com',
]

const avatarCases = [
  ['hash only', { hash: ADA }],
  ['uppercase hash is lowercased', { hash: ADA.toUpperCase() }],
  ['md5 hash', { hash: MD5 }],
  ['every option on a hash', { hash: ADA, size: 128, default: 'identicon', rating: 'pg', format: 'webp', quality: 70, forceDefault: true, key: 'pk_x', name: 'Ada Lovelace' }],
  ['forceDefault false is omitted', { hash: ADA, forceDefault: false }],
  ['size upper bound', { hash: ADA, size: 2048 }],
  ['size one', { hash: ADA, size: 1 }],
  ['style 404', { hash: ADA, default: '404' }],
  ['style mp', { hash: ADA, default: 'mp' }],
  ['style robohash', { hash: ADA, default: 'robohash' }],
  ['style initials with name', { hash: ADA, default: 'initials', name: 'Ada' }],
  ['empty default is ignored', { hash: ADA, default: '' }],
  ['https default url is form-encoded', { hash: ADA, default: 'https://cdn.example.com/a b.png?x=1&y=2' }],
  ['https default is case insensitive', { hash: ADA, default: 'HTTPS://cdn.example.com/a.png' }],
  ['name with unicode and specials', { hash: ADA, name: 'Zoë ~*()!' }],
  ['key with specials', { hash: ADA, key: 'pk_a b+c' }],
  ['quality upper bound', { hash: ADA, quality: 100, format: 'jpeg' }],
  ['rating r', { hash: ADA, rating: 'r' }],
  ['rating x and png', { hash: ADA, rating: 'x', format: 'png' }],
  ['custom base url strips trailing slashes', { hash: ADA, baseUrl: 'http://localhost:8787///' }],
  ['empty base url stays empty', { hash: ADA, baseUrl: '' }],
  ['handle', { handle: 'alice.example.com', size: 64 }],
  ['handle with @ and uppercase', { handle: '@Alice.Example.com' }],
  ['handle with surrounding whitespace', { handle: '  alice.example.com ' }],
  ['did', { did: 'did:plc:abc123' }],
  ['did keeps case', { did: 'did:plc:AbC123', baseUrl: 'http://localhost:8787/' }],
  ['did web', { did: 'did:web:example.com' }],
  ['did with @ and whitespace', { did: ' @did:plc:abc123 ' }],
  ['empty hash with handle uses the handle', { hash: '', handle: 'alice.example.com' }],
  ['empty did with handle uses the handle', { did: '', handle: 'alice.example.com' }],
  ['no identity', {}],
  ['empty identity', { hash: '' }],
  ['two identities', { hash: ADA, handle: 'a.example.com' }],
  ['handle and did', { handle: 'a.example.com', did: 'did:plc:abc' }],
  ['raw email as hash', { hash: 'ada@example.com' }],
  ['short hash', { hash: 'abcd' }],
  ['hash of wrong length', { hash: ADA + '0' }],
  ['size zero', { hash: ADA, size: 0 }],
  ['size too large', { hash: ADA, size: 4096 }],
  ['size just over', { hash: ADA, size: 2049 }],
  ['size negative', { hash: ADA, size: -5 }],
  ['quality zero', { hash: ADA, quality: 0 }],
  ['quality too large', { hash: ADA, quality: 101 }],
  ['http default', { hash: ADA, default: 'http://x.example/a.png' }],
  ['unknown default', { hash: ADA, default: 'color' }],
  ['gravatar mm is not a style', { hash: ADA, default: 'mm' }],
  ['did without scheme', { did: 'alice' }],
  ['did with unsupported method', { did: 'did:key:abc' }],
  ['did with bad characters', { did: 'did:plc:ab/c' }],
  ['did with empty body', { did: 'did:plc:' }],
  ['handle with bad characters', { handle: 'alice example.com' }],
  ['handle with underscore', { handle: 'alice_b.example.com' }],
  ['handle too long', { handle: 'a'.repeat(254) }],
  ['handle at max length', { handle: 'a'.repeat(253) }],
]

const profileCases = [
  ['handle with key', { id: 'alice.example.com', key: 'pk_x' }],
  ['hash', { id: ADA }],
  ['did is encoded', { id: 'did:plc:abc123' }],
  ['at sign and whitespace are stripped', { id: ' @alice.example.com ' }],
  ['key is percent-encoded', { id: 'alice.example.com', key: 'pk_a b+c' }],
  ['custom base url', { id: 'alice.example.com', baseUrl: 'https://img.example/' }],
  ['percent sign is allowed', { id: 'a%20b' }],
  ['email is rejected', { id: 'ada@example.com' }],
  ['empty id', { id: '' }],
  ['space inside id', { id: 'a b' }],
  ['id too long', { id: 'a'.repeat(254) }],
  ['id at max length', { id: 'a'.repeat(253) }],
]

function run(fn, options) {
  try {
    return { expected: fn(options) }
  } catch (e) {
    if (!(e instanceof TypeError)) throw e
    return { error: e.message }
  }
}

// Plugin base URL rule (WordPress, phpBB, Flarum, NodeBB, Discourse). It is not in packages/avatar, so the expected
// values are written out here. expected null means the plugin rejects the input and uses its default base URL.
const baseUrlCases = [
  ['plain origin', 'https://img.blueyvatar.com', 'https://img.blueyvatar.com'],
  ['uppercase scheme and host', 'HTTPS://Img.BlueyVatar.com', 'https://img.blueyvatar.com'],
  ['trailing slashes', 'https://img.blueyvatar.com///', 'https://img.blueyvatar.com'],
  ['surrounding spaces', '  https://img.example.org  ', 'https://img.example.org'],
  ['port', 'https://avatars.example.org:8443/', 'https://avatars.example.org:8443'],
  ['highest port', 'https://h.example:65535', 'https://h.example:65535'],
  ['port zero', 'https://h.example:0', null],
  ['port too large', 'https://h.example:65536', null],
  ['dangling colon', 'https://h.example:', null],
  ['path kept, case kept', 'https://avatars.example.org/Prefix/', 'https://avatars.example.org/Prefix'],
  ['nested path', 'https://h.example/a/b//', 'https://h.example/a/b'],
  ['query', 'https://h.example/?a=1', null],
  ['empty query marker', 'https://h.example/x?', null],
  ['fragment', 'https://h.example/#x', null],
  ['credentials', 'https://user:pw@h.example', null],
  ['user only', 'https://user@h.example', null],
  ['http', 'http://img.blueyvatar.com', null],
  ['protocol relative', '//img.blueyvatar.com', null],
  ['javascript', 'javascript:alert(1)', null],
  ['empty', '', null],
  ['no host', 'https://', null],
  ['dot dot host', 'https://..', null],
  ['empty label', 'https://a..example.org', null],
  ['space in path', 'https://h.example/a b', null],
]

const vectors = {
  description:
    'Shared test vectors for the BlueyVatar Swift and Kotlin SDKs. Generated from packages/avatar by integrations/generate-sdk-test-vectors.mjs. Do not edit by hand.',
  version: 1,
  emailHash: await Promise.all(emails.map(async (input) => ({ input, expected: await emailHash(input) }))),
  avatarUrl: avatarCases.map(([name, options]) => ({ name, options, ...run(avatarUrl, options) })),
  profileUrl: profileCases.map(([name, options]) => ({ name, options, ...run(profileUrl, options) })),
  baseUrl: baseUrlCases.map(([name, input, expected]) => ({ name, input, expected })),
}

const json = JSON.stringify(vectors, null, 2) + '\n'
const out = process.argv[2]
if (out) writeFileSync(out, json, 'utf8')
else process.stdout.write(json)
