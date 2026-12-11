# BlueyVatar

BlueyVatar is a Gravatar-style avatar service built on atproto. Users keep their avatar images and profile records in their own repository on their own PDS. The service indexes those records, links verified email hashes to atproto identities, and serves resized avatars through Cloudflare's free CDN at Gravatar-compatible URLs (`/avatar/{sha256}`, or `/avatar/{md5}` for older Gravatar clients), with atproto identities as a second route (`/u/{handle-or-did}`).

This code follows the product spec at [docs/spec/blueyvatar-product-spec-v16.md](docs/spec/blueyvatar-product-spec-v16.md). Section numbers in code comments refer to the current spec.

## Layout

| Path | What it holds |
| --- | --- |
| `packages/core` | Shared logic: query parameters, ratings, tier entitlements, profile source adapters, identity resolution order, email hashing. Lexicon types are generated into `packages/core/src/lexicons` (gitignored). |
| `apps/delivery` | Delivery API (Hono on Node). Entitlement checks, rate limits, usage metering, visibility rules, and image resizing in a sandboxed child process using sharp. |
| `apps/indexer` | Follows Tap and writes image, profile, claim, and repo status changes to Postgres. |
| `apps/web` | Next.js app: sign-in with atproto OAuth (confidential client), profile pages, and the OAuth client metadata document. |
| `lexicons/com/blueyvatar` | The service's own lexicons: `image`, `profile`, `claim`, `attestation`, and the `authFull` permission set. |
| `tools/lexicon` | Lexicon validator and publish script (`pnpm lexicons:validate`, `lexicons:dry-run`, `lexicons:publish`, `lexicons:verify`). |
| `lexicons/vendor` | Lexicons installed with `lex install` and pinned by CID in `lexicons.json`. |
| `db/migrations` | Postgres schema, applied in file order by `tools/migrate`. |
| `tools/migrate` | Migration runner (`pnpm db:migrate`). |
| `Dockerfile`, `fly/` | One image and per-app Fly.io config. See [docs/deploy.md](docs/deploy.md). |

## More documentation

- [docs/self-hosting-v2.md](docs/self-hosting-v2.md): components, environment variables, migrations, and a Docker Compose example for running your own instance.
- [CONTRIBUTING.md](CONTRIBUTING.md): setup, commands, tests, and pull request conventions.
- [SECURITY.md](SECURITY.md): how to report a vulnerability.
- [docs/research/tangled-mirror-v1.md](docs/research/tangled-mirror-v1.md#mirror-setup): read-only mirror on Tangled, the atproto git forge (GitHub stays canonical).

## Local development

Requirements: Node 22 and pnpm 10.28.0 (`corepack enable` picks up the version from `package.json`).

```sh
pnpm install
cp .env.example .env            # optional for local runs (shared variables; app-specific ones are in apps/*/.env.example)
pnpm lex:build                  # generate lexicon types into packages/core/src/lexicons
pnpm build:libs                # typecheck and tests import the built output of core, hovercards, and avatar
pnpm typecheck
pnpm test
```

Run the services:

```sh
pnpm --filter @blueyvatar/delivery build && pnpm --filter @blueyvatar/delivery start   # port 3001
pnpm --filter @blueyvatar/indexer build && pnpm --filter @blueyvatar/indexer start     # needs a running Tap
pnpm --filter @blueyvatar/web dev                                                      # port 3000
```

The delivery API refuses to start without `DATABASE_URL`; the indexer logs its writes to the console without it. To use Postgres, create a database, apply the migrations, and set `DATABASE_URL`:

```sh
DATABASE_URL=postgres://... pnpm db:migrate
```

Production runs on Fly.io with Neon Postgres. Apps connect through Neon's pooled endpoint (`DATABASE_URL`). Migrations prefer `MIGRATE_DATABASE_URL`, then `DATABASE_URL_DIRECT` (the direct endpoint), then `DATABASE_URL`, because the pooled endpoint does not hold session-level advisory locks reliably.

Migrations use a small in-repo runner (`tools/migrate`, built on `pg`). It applies `db/migrations/*.sql` in filename order, one transaction per file, records them in `schema_migrations`, and skips files already applied. Deploys run from `.github/workflows/deploy.yml` and are covered in [docs/deploy.md](docs/deploy.md).

The Postgres integration tests run when `TEST_DATABASE_URL` is set. Each run creates and drops its own schema, so a shared scratch database is fine. The delivery test script builds `dist` first, because the sandboxed resizer test runs the compiled worker.

### Lexicons

`lex install` manages its target directory and deletes any lexicon JSON file missing from `lexicons.json`. For that reason, third-party lexicons go in `lexicons/vendor` and the service's own lexicons stay outside it. Always install through the script:

```sh
pnpm lex:install com.atproto.some.nsid   # writes lexicons/vendor and updates lexicons.json
pnpm lex:build                           # reads all of lexicons/, including vendor
```

`lex install` resolves lexicon authorities with DNS TXT lookups (`_lexicon.<authority>`), so it needs normal DNS access.

`pnpm lexicons:validate` checks every lexicon file against the Lexicon and Permissions specs, and `pnpm lexicons:dry-run` prints what publishing would write plus the DNS TXT record. Publishing steps are in [docs/deploy.md](docs/deploy.md).

### Secrets

Secrets (database credentials, the Tap admin password, the OAuth client signing key) live in Infisical. `.env.example` lists the variables several apps share, and `apps/web/.env.example`, `apps/delivery/.env.example`, and `apps/indexer/.env.example` list the rest. Never commit a filled-in `.env`.

## Phase 1 TODO

- [x] Web: complete the OAuth sign-in and callback routes with `@atproto/oauth-client-node`, loading the signing key from Infisical.
- [x] Web: record editor for `com.blueyvatar.image`, `com.blueyvatar.profile`, and `com.blueyvatar.claim`, including blob upload.
- [x] Web: email linking (spec section 6): read `email` and `emailConfirmed` from `getSession`, the trusted PDS host list, the one-time code fallback, and unlinking.
- [x] Web: account and license dashboard: issue, label, rotate, and revoke `sk_` and `pk_` keys (store only the SHA256 and a display prefix), plus domain lists for publishable keys.
- [x] Web: visibility rule settings, with the plain-language notice that repo data stays public (spec section 10.2).
- [x] Claims: GitHub and Mastodon OAuth, rel="me" for websites, Instagram and X, attestations (Postgres, plus the service repo when `SERVICE_REPO_DID` and `SERVICE_APP_PASSWORD` are set). Follow-up: scheduled re-verification, TikTok and Threads.
- [x] Indexer: deploy Tap on Fly.io with the service profile as the signal collection and the seven collections as filters; implement the `onPurge` hook for cache warming (done: see docs/deploy.md, CDN cache warming).
- [ ] Delivery: count the `transform` meter when a new variant is generated (planned). Usage alerts at 80 and 100 percent of included volume are done (`apps/delivery/src/alerts.ts`).
- [x] Database: migration runner (`tools/migrate`) and daily cleanup of expired `rate_windows` rows (indexer job).
- [x] Adapters: Tangled profile avatar field confirmed against live repos; `org.tangled.actor.profile` enabled, with `sh.tangled.actor.profile` as a fallback (`docs/research/tangled-collection-v2.md`).
- [ ] Lexicons: name cleared, validator, permission set, publish script, and the `OAUTH_USE_PERMISSION_SET` flag are in place. Remaining at deploy: run the publish and create the `_lexicon.blueyvatar.com` TXT record (docs/deploy.md).
- [x] Billing: Stripe Checkout, Customer Portal, and a signed webhook (spec section 12.1). Follow-up: a Plus price, the overage rate, and the Stripe dashboard setup in docs/deploy.md.

## License

Licensed per component: AGPL-3.0-only for the apps, `packages/*`, and `tools/migrate`, Apache-2.0 for `lexicons/com/blueyvatar`. See [docs/licensing-v2.md](docs/licensing-v2.md) and the `LICENSE` file in each directory.
