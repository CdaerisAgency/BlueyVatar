# BlueyVatar avatars for NodeBB

Serves NodeBB user avatars from a BlueyVatar delivery host. The member's email is hashed with SHA-256 on your forum server (see `docs/api/hashing-v1.md`), so the raw email never appears in a URL. The URL is `{base}/avatar/{sha256}?d={style}`.

License: Apache-2.0, the same as the WordPress plugin (see `LICENSE`).

## Install

This plugin is not on npm. Install it from a copy of this folder.

1. Copy `integrations/nodebb` to a folder outside your NodeBB tree, for example `/opt/nodebb-plugin-blueyvatar`.
2. In your NodeBB directory run `npm install /opt/nodebb-plugin-blueyvatar`. NodeBB finds plugins by the `nodebb-plugin-` name prefix.
3. In the Admin Control Panel open Extend, Plugins, activate "nodebb-plugin-blueyvatar", then rebuild and restart NodeBB when it asks.
4. Open Plugins, BlueyVatar to set the options.

Do not run this folder's `npm install` inside the BlueyVatar repository. The plugin has no dependencies, and this folder is not part of the repository's pnpm workspace.

## Settings

| Field | Default | Notes |
| --- | --- | --- |
| Delivery base URL | `https://img.blueyvatar.com` | HTTPS only. A path, query, or credentials are dropped. Anything invalid falls back to the default. |
| Default image | `identicon` | The `d` style shown when a member has no BlueyVatar profile. |
| Keep pictures members uploaded | on | When on, a member's uploaded forum picture is left alone. Turn it off to replace every picture. |

## How it works

- The plugin listens to `filter:user.getFields`. NodeBB fires it from `User.getUsersFields` after reading the user hashes, with `{ uids, users, fields }`. When `picture` is among the requested fields, the plugin sets `picture` on each local member.
- A member counts as having an upload when `picture` equals `uploadedpicture`. NodeBB always loads `uploadedpicture` when `picture` is requested.
- The email is read with `db.getObjectsFields(['user:<uid>'], ['email'])` instead of `User.getUsersFields`, which would fire the same hook again.
- Guests, remote (federated) users, and members with no stored email are left as NodeBB built them.
- `static:app.load` and `filter:admin.header.build` register the admin page. Settings are saved with the ACP `settings` module under the key `blueyvatar` and read with `meta.settings.get`. The plugin caches them for 30 seconds.
- `lib/url.js` holds the hash and URL builder with no NodeBB calls. `test/url.test.js` tests it.

## Tests

```sh
cd integrations/nodebb
npm test
```

This runs `node --test test/*.test.js` and needs Node 18 or later. It tests the URL builder only. The hooks need a running NodeBB and are untested here.

## Sources

- Plugin structure and `plugin.json` fields: https://docs.nodebb.org/development/plugins/plugin.json/
- Hooks section of `plugin.json` and the `nodebb-plugin-` name and `nbbpm.compatibility` rules: https://docs.nodebb.org/development/plugins/hooks/
- Admin page route (`static:app.load`, `setupAdminPageRoute`, `filter:admin.header.build`): https://docs.nodebb.org/development/plugins/routes/
- Admin settings form, `settings` module, `meta.settings.get`: https://docs.nodebb.org/development/plugins/settings/
- `filter:user.getFields` payload, `uploadedpicture` handling, and the `ensureRequiredFields` list: https://github.com/NodeBB/NodeBB/blob/develop/src/user/data.js. The hook docs page does not list it, so the source is the reference.

## Limits

- `nbbpm.compatibility` is set to `^4.0.0` because the documented admin script uses ES module `import` syntax. The lowest NodeBB version this works on is Unknown; it was not tested on any version.
- A person sees their image only when they have a BlueyVatar profile with a verified email. Everyone else sees the default style.
- Cached settings can take up to 30 seconds to apply after a save.
- Publishable keys (`token=`) are not supported.
