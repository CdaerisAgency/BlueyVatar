# BlueyVatar avatars for Flarum

Serves Flarum avatars from a BlueyVatar delivery host. The member's email is hashed with SHA-256 on your forum server (see `docs/api/hashing-v1.md`), so the raw email never appears in a URL. The URL is `{base}/avatar/{sha256}?d={style}`.

License: Apache-2.0, the same as the WordPress plugin (see `LICENSE`).

Requires Flarum 2.x. Flarum 1.x has no avatar driver extender, and this extension does not support it.

## Install

This extension is not on Packagist. Install it from a copy of this folder.

1. Copy `integrations/flarum` to a folder next to your Flarum install, for example `/opt/flarum-blueyvatar`.
2. Build the admin JavaScript once: `cd /opt/flarum-blueyvatar/js && npm install && npm run build`. This writes `js/dist/admin.js`, which `extend.php` loads.
3. In your Flarum directory add a path repository and require the package:
   ```sh
   composer config repositories.blueyvatar path /opt/flarum-blueyvatar
   composer require cdaeris/flarum-blueyvatar:@dev
   php flarum cache:clear
   ```
4. In the admin dashboard enable "BlueyVatar Avatars" and set the options on its page.
5. On the Basics page set Avatar driver to `blueyvatar`. Without this the extension does nothing.

## Settings

| Field | Default | Notes |
| --- | --- | --- |
| Delivery base URL | `https://img.blueyvatar.com` | HTTPS only. A path, query, or credentials are dropped. Anything invalid falls back to the default. |
| Default image | `identicon` | The `d` style shown when a member has no BlueyVatar profile. |
| Keep pictures members uploaded | on | When off, BlueyVatar replaces uploaded pictures too. |

## How it works

- `Extend\User::avatarDriver('blueyvatar', BlueyvatarDriver::class)` adds a driver to the core `avatar_driver` setting. Flarum calls the driver from `User::getAvatarUrlAttribute` only when the user has no uploaded avatar, so uploads win by default.
- `BlueyvatarDriver` hashes `$user->email` and builds the URL with `UrlBuilder`. Users without an email get `null`, which is the core default.
- `avatarSrcset` returns `null`, because the driver does not know the rendered size.
- When "Keep pictures members uploaded" is off and the driver is `blueyvatar`, `Extend\ApiResource` overrides the `avatarUrl` and `avatarSrcset` fields of `UserResource` so the driver answers for everyone.
- `Extend\Settings::default` sets the defaults. `Extend\Admin` in `js/src/admin/extend.ts` adds the settings form. Setting keys use the prefix `cdaeris-blueyvatar.`.
- `src/UrlBuilder.php` holds the hash and URL builder with no Flarum calls. `tests/test-url.php` tests it.

## Tests

```sh
php integrations/flarum/tests/test-url.php
```

The script prints `ok` and exits 0, or prints each failure and exits 1. It needs PHP 8.3 or later and tests the URL builder only. The driver and extenders need a running Flarum 2.x and are untested here.

## Sources

- Avatar driver extender, `Extend\User::avatarDriver`: https://github.com/flarum/framework/blob/2.x/framework/core/src/Extend/User.php
- Driver interface (`avatarUrl`, `avatarSrcset`): https://github.com/flarum/framework/blob/2.x/framework/core/src/User/Avatar/DriverInterface.php
- Where core calls the driver and the `avatar_driver` setting: https://github.com/flarum/framework/blob/2.x/framework/core/src/User/User.php and https://github.com/flarum/framework/blob/2.x/framework/core/src/User/UserServiceProvider.php
- `Extend\ApiResource` with `->field()`, and the `avatarUrl` and `avatarSrcset` fields of `UserResource`: https://docs.flarum.org/extend/api-resources and https://github.com/flarum/framework/blob/2.x/framework/core/src/Api/Resource/UserResource.php
- `Extend\Settings::default`: https://docs.flarum.org/extend/settings
- Admin settings form (`Extend.Admin().setting()`, `admin/extend.ts`): https://docs.flarum.org/extend/admin/

## Limits

- The 2.x documentation pages did not describe `Extend\User::avatarDriver`, so its behavior comes from the framework source linked above.
- `js/package.json` pins `flarum-webpack-config`, `flarum-tsconfig`, and `typescript` to `*` because the versions Flarum 2.x expects were not checked. Align them with the output of the Flarum CLI scaffold before release.
- The label shown for the `blueyvatar` choice in the Avatar driver dropdown is Unknown. It may show the identifier.
- A person sees their image only when they have a BlueyVatar profile with a verified email. Everyone else sees the default style.
- Lowercasing uses `mb_strtolower` when PHP has mbstring. Without it only ASCII letters are lowercased, so an address with non-ASCII capitals can hash differently from the JavaScript package.
- Publishable keys (`token=`) are not supported.
