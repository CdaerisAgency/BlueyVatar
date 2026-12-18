# Deploying by hand: checks before and after

What to check when an agent or a person runs `fly deploy` from a workstation instead of the CI workflow ([CI deploys](ci-deploys-v3.md)). Written from the deploys of 2026-12-17, when delivery, web and indexer went to staging and then production by hand. AGENTS.md says when an agent may deploy: only for the action the owner named in the current conversation.

## Before

1. **Log in.** `fly auth whoami` prints the account. A session can expire between deploys ("your flyctl session has expired"). The owner runs `fly auth login`, which opens a browser to sign in; an agent never signs in.
2. **Find out what each app runs now.** `fly releases --app <app> --image` lists releases and image tags. Fly records no commit for an image (`fly image show` has an empty LABELS column), so the running commit is Unknown. The default tag `deployment-<ULID>` holds the build time: the first 10 characters of the ULID are a Crockford base32 millisecond timestamp. Matching that time against `git log origin/main` gives the likely commit, which is an inference: a deploy can come from any branch or working tree.
3. **List what the deploy ships.** `git log --format='%h %s' <running commit>..<target> -- apps/<app> packages/core` and the same for `db/migrations`. On 2026-12-17 a one-file delivery fix shipped 11 other pull requests and 3 migrations, because production was six days behind `main`. Tell the owner the whole list before deploying; their approval covers what they were told.
4. **Check the migrations.** A delivery deploy runs every pending migration against that environment's database (`release_command` in `fly/delivery.toml`, see [Migrations](migrations-v3.md)). Web and indexer deploys run none. Read each pending file; a rollback does not undo one.
5. **Deploy from a clean checkout of the exact commit.** `.dockerignore` does not leave out untracked files, `testing/results/` or `testing/evidence/`, so a deploy from a working tree with local files sends them to the builder. Use a detached worktree and remove it after:

   ```sh
   git fetch origin main
   git worktree add --detach ../deploy-<app> <commit>
   cd ../deploy-<app>
   # fly deploy ... (commands below)
   cd - && git worktree remove --force ../deploy-<app>
   ```

6. **Staging first.** Deploy the same commit to the staging app, check it as below, then production.

## Commands

The staging overrides are explained in [Staging](staging-v2.md). Production uses the app name in each `fly/*.toml` and no overrides, as `.github/workflows/deploy-fly.yml` does.

```sh
# delivery (runs migrations)
fly deploy --config fly/delivery.toml --app blueyvatar-delivery-staging --dockerfile Dockerfile --remote-only
fly deploy --config fly/delivery.toml --app blueyvatar-delivery --dockerfile Dockerfile --remote-only

# web
fly deploy --config fly/web.toml --app blueyvatar-web-staging --dockerfile Dockerfile --remote-only \
  --build-arg PUBLIC_URL=https://staging.blueyvatar.com --env SITE_NOINDEX=true
fly deploy --config fly/web.toml --app blueyvatar-web --dockerfile Dockerfile --remote-only

# indexer
fly deploy --config fly/indexer.toml --app blueyvatar-indexer-staging --dockerfile Dockerfile --remote-only \
  --env TAP_URL=http://blueyvatar-tap-staging.internal:2480
fly deploy --config fly/indexer.toml --app blueyvatar-indexer --dockerfile Dockerfile --remote-only
```

`fly deploy` takes `--image-label` (the image tag) and `--label` (image metadata). Recording the commit with one of them would answer step 2 directly. **Unconfirmed:** neither was tried, so whether `fly image show` then shows the commit is not known.

## During

- **Registry upload error.** Both indexer builds on 2026-12-17 printed `failed commit on ref "layer-sha256:..." ... 502 Bad Gateway` while pushing one layer, then finished, and the new release ran. Do not read that line as a failed deploy. Check the release instead: `fly releases --app <app>` shows a new version, and `fly status --app <app>` shows the machines on it.
- **Indexer health check at start.** The `indexer_ready` check fails for a few seconds while the app starts, then passes. `fly logs --app <app> --no-tail` shows "indexer starting" with the Tap address; the staging one must name `blueyvatar-tap-staging`.

## After

1. **Machines.** `fly status --app <app>`: every machine on the new version, the check passing. A standby machine (marked †) stays stopped.
2. **Logs.** `fly logs --app <app> --no-tail` for a minute or two: no `"level":"error"` lines. Warnings about settings that are not set (Cloudflare purge keys, `EFFECTS_TICK_SECRET`, `LABELER_DIDS`, the moderation digest address) are configuration, not the deploy.
3. **Smoke test.** Always set `SMOKE_HANDLE` to an account with an avatar, so the run reaches `/img`:

   ```sh
   SMOKE_HANDLE=<handle> pnpm smoke --env production
   SMOKE_HANDLE=<handle> SMOKE_WEB_URL=https://staging.blueyvatar.com SMOKE_DELIVERY_URL=https://img-staging.blueyvatar.com pnpm smoke --env staging
   ```

   Staging needs the two URLs, or `SMOKE_ORIGIN_SECRET`, for the reason in [CI deploys](ci-deploys-v3.md). The staging Stripe webhook check fails with 503 until staging has `STRIPE_WEBHOOK_SECRET`.

   Without `SMOKE_HANDLE` the `/img` check is skipped. On 2026-12-17 every real avatar on staging answered 502 because the Bluesky PDS began answering `com.atproto.sync.getBlob` with a 307 to its blob store and delivery refused redirects (issue #462, fixed by #466). The checks that ran without a handle all passed.
4. **Staging QA run.** After a web or delivery deploy to staging, run the QA plan in `testing/` (start at `testing/RUNBOOK-v6.md`) with `pnpm -s qa new-run --tier full --build <commit>`. It covers the account pages, phone widths and image delivery that the smoke test does not.
5. **Production web.** Canonical links name `blueyvatar.com` and there is no `x-robots-tag` header (the staging-only `SITE_NOINDEX` must not reach production).

## Rolling back

See [CI deploys](ci-deploys-v3.md), "Roll back production". The release before each deploy stays in the registry, for example `fly releases --app blueyvatar-delivery --image` lists it.
