import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const script = fileURLToPath(new URL('./check-test-db.mjs', import.meta.url))

function run(env) {
  const base = { ...process.env }
  delete base.CI
  delete base.TEST_DATABASE_URL
  return spawnSync(process.execPath, [script], { env: { ...base, ...env }, encoding: 'utf8' })
}

test('CI fails when TEST_DATABASE_URL is missing', () => {
  const result = run({ CI: 'true' })
  assert.equal(result.status, 1)
  assert.match(result.stderr, /TEST_DATABASE_URL is not set/)
})

test('a local run without TEST_DATABASE_URL warns and continues', () => {
  const result = run({})
  assert.equal(result.status, 0)
  assert.match(result.stderr, /WARNING: TEST_DATABASE_URL is not set/)
})

test('passes when TEST_DATABASE_URL is set in CI', () => {
  const result = run({ CI: 'true', TEST_DATABASE_URL: 'postgres://postgres:postgres@localhost:5432/blueyvatar_test' })
  assert.equal(result.status, 0)
  assert.equal(result.stderr, '')
})
