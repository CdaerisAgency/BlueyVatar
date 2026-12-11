// The Postgres test suites skip when TEST_DATABASE_URL is unset. In CI that skip must fail the run;
// on a developer machine without Postgres it stays a skip, but a loud warning says what was skipped.
if (process.env.TEST_DATABASE_URL) process.exit(0)

const message =
  'TEST_DATABASE_URL is not set, so the Postgres test suites will be skipped. ' +
  'Start a local Postgres and set the variable (see CONTRIBUTING.md).'

if (process.env.CI) {
  console.error(`::error::${message}`)
  process.exit(1)
}
console.warn(`\n*** WARNING: ${message}\n`)
