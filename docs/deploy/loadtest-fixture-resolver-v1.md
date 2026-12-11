# Load-test fixture resolver (staging only)

Issue #149. The load-test seed (`tools/loadtest/src/seed.mjs`) writes synthetic accounts: DIDs that start with `did:plc:zzlt` and handles that end in `.loadtest.invalid`. They do not exist on plc.directory or any PDS, so the normal resolver would send a failed lookup to plc.directory for each of them, up to 200 per second during a run.

`LOADTEST_FIXTURE_RESOLVER=1` makes the delivery app answer those identifiers itself:

- Identity comes from the seeded `repos` row. An unseeded `did:plc:zzlt...` DID or `*.loadtest.invalid` handle is a miss (404 with `d=404`). It is never passed on to plc.directory, DNS, or a PDS.
- Avatar candidates come from the seeded `images` rows. Profile records, gallery items, and repo apps are empty.
- A blob fetch returns one synthetic 1024 by 1024 noise JPEG, made once in a forked worker on the first request.
- Every other DID and handle goes to the normal resolver, so real staging accounts keep working during the test.

The code is `apps/delivery/src/fixture-resolver.ts`. `tools/loadtest/src/local-server.mjs` uses the same class for local runs.

## Guard

Only the exact value `1` turns it on. At startup the delivery app refuses to start, with a message naming the variable, when the flag is set and:

- `FLY_APP_NAME` is set and does not end in `-staging` (production is `blueyvatar-delivery`), or
- `FLY_APP_NAME` is unset and `NODE_ENV` is `production` (the Docker image sets `NODE_ENV=production`).

It also needs `DATABASE_URL`. When it is on, the app logs a warning at startup that starts with `LOADTEST_FIXTURE_RESOLVER=1: the load-test fixture resolver is ON`.

## Turning it on and off

Never put the variable in `fly/delivery.toml`. Production deploys from the same file and would refuse to start. Pass it on the staging deploy command only, the same way the indexer staging deploy passes `--env` (see [Staging](staging-v2.md)):

```sh
# On (owner approval needed for this staging deploy)
fly deploy --config fly/delivery.toml --app blueyvatar-delivery-staging --dockerfile Dockerfile --remote-only \
  --env LOADTEST_FIXTURE_RESOLVER=1

# Off: redeploy staging without the --env flag, then confirm with the pre-run check that it is off
fly deploy --config fly/delivery.toml --app blueyvatar-delivery-staging --dockerfile Dockerfile --remote-only
```

A CI deploy of staging (a merge to `main` while `FLY_DEPLOY_ENABLED` is `true`, see [CI deploys](ci-deploys-v2.md)) does not pass the flag, so it is expected to turn it off in the middle of a run (**unconfirmed**: Fly's documentation was not checked for whether a later deploy keeps a value set with `--env`). Either way, check it before each run with the request in the load-test steps (`docs/research/load-test-v2.md`, "Running it against staging after deploy").
