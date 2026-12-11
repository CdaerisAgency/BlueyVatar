# Staging

Staging runs as a second set of Fly apps in the same organization, named `blueyvatar-<app>-staging`. The configs in `fly/` keep the production app names, so staging overrides them on the command line. Staging uses the Neon `staging` branch. Its secrets live in the Infisical `prod` environment under a `STAGING_` prefix (see Infisical secrets).

```sh
fly apps create blueyvatar-tap-staging   # repeat for web, delivery, indexer
fly volumes create tap_data --app blueyvatar-tap-staging --region iad --size 1

fly deploy --config fly/tap.toml --app blueyvatar-tap-staging
fly deploy --config fly/delivery.toml --app blueyvatar-delivery-staging --dockerfile Dockerfile --remote-only
fly deploy --config fly/web.toml --app blueyvatar-web-staging --dockerfile Dockerfile --remote-only \
  --build-arg PUBLIC_URL=https://staging.blueyvatar.com --env SITE_NOINDEX=true
fly deploy --config fly/indexer.toml --app blueyvatar-indexer-staging --dockerfile Dockerfile --remote-only \
  --env TAP_URL=http://blueyvatar-tap-staging.internal:2480
```

The indexer needs the `--env` override because `fly/indexer.toml` points at the production Tap. The CI workflow deploys these staging apps too (see CI deploys). Tap staging is deployed by hand.

The web deploy needs two overrides (issue #419):

- `--build-arg PUBLIC_URL=https://staging.blueyvatar.com`. Next.js prerenders the static pages (`/`, `/docs`, `/privacy`, `/policy`, `/changelog`, `/accessibility`, `robots.txt`, the changelog feed) during `next build`, and their canonical links and Open Graph URLs come from `PUBLIC_URL`. The Fly secret is only set at run time, so without the build arg those pages name the production host. The build arg must match the staging app's `PUBLIC_URL` secret. Production passes no build arg and gets the default, `https://blueyvatar.com`.
- `--env SITE_NOINDEX=true`. Every staging response then carries `X-Robots-Tag: noindex`, so search engines keep staging out of their index. `robots.txt` still allows crawling, because a crawler has to fetch a page to see its noindex header.
