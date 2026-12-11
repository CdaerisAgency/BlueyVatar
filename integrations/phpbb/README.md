# BlueyVatar Avatars for phpBB

A phpBB extension that serves Gravatar avatars from a BlueyVatar delivery host instead of gravatar.com. Each member's email is trimmed, lowercased, and hashed with SHA-256 on your forum server. The email never appears in a page or a URL.

It is the phpBB counterpart of the WordPress plugin in `integrations/wordpress/`, and it builds the same `/avatar/{sha256}?s=...&d=...` URL. Hashing rules are in `docs/api/hashing-v1.md`. This extension is not in the phpBB extensions directory yet.

## Requirements

- phpBB 3.3 or later.
- PHP 7.4 or later.

## Install

1. Copy this folder to `ext/cdaeris/blueyvatar/` in your phpBB install. The result must contain `ext/cdaeris/blueyvatar/composer.json`. Leave out `tests/` and `phpunit.xml.dist` on a live forum if you like.
2. In the Administration Control Panel, open Customise, Manage extensions, find BlueyVatar Avatars, and click Enable.
3. Open Extensions, BlueyVatar Avatars, Settings.
4. Make sure the Gravatar avatar type is enabled under General, Board configuration, Avatar settings. Members then pick Gravatar in their profile and type their email there.

## Settings

| Field | Default | Notes |
| --- | --- | --- |
| Delivery base URL | `https://img.blueyvatar.com` | HTTPS only, no query string. Self-hosters enter their own host. An empty value means the default. |
| Default image | `identicon` | One of `404`, `mp`, `identicon`, `monsterid`, `wavatar`, `retro`, `robohash`, `pagan`, `initials`, `blank`. Shown when the member has no BlueyVatar profile with a verified email. |
| Maximum rating | `g` | One of `g`, `pg`, `r`, `x`. Sent as `r=`. |
| Always show the default image | Off | Sent as `f=y`. Everyone sees the default image, including members with a BlueyVatar profile. |

## How it works

phpBB's Gravatar avatar driver builds the URL in `get_gravatar_url()` and then dispatches the `core.get_gravatar_url_after` event with two variables:

- `row`: the user or group data. `row['avatar']` holds the email the member typed, and `row['avatar_width']` and `row['avatar_height']` hold the size.
- `url`: the Gravatar URL phpBB built.

The listener in `event/listener.php` reads `row`, hashes the email, and replaces `url` with the BlueyVatar URL. The size sent is the larger of width and height, as phpBB does. If the email is empty or the saved base URL is invalid, the URL stays as phpBB built it.

The hash and URL logic is in `core/url_builder.php`. It calls no phpBB code, and its allowed style and rating lists and 2048 size cap match the WordPress plugin.

Source for the event name, its arguments, and the `row['avatar']` email: the phpBB driver, [`phpBB/phpbb/avatar/driver/gravatar.php`](https://github.com/phpbb/phpbb/blob/master/phpBB/phpbb/avatar/driver/gravatar.php), method `get_gravatar_url`. The event is marked `@since 3.1.7-RC1` there. Read on 2026-12-04.

## Limits

- Only members who chose the Gravatar avatar type are affected. The event fires only from that driver. Uploaded, remote, and group avatars are untouched.
- A person sees their image only when they have a BlueyVatar profile with a verified email. Everyone else sees the default image.
- Lowercasing uses `mb_strtolower` when PHP has mbstring. Without mbstring only ASCII letters are lowercased, so an address with non-ASCII capitals can hash differently from the JavaScript package.
- Publishable keys (`token=`) are not supported in this version.
- The ACP page and migration follow phpBB's extension conventions but have not been run in a live phpBB install. Test on a staging board first.

## Tests

The URL builder has PHPUnit tests that need no phpBB. From this folder:

```sh
composer install
vendor/bin/phpunit
```

## License

Apache-2.0, the same as the WordPress plugin. See `LICENSE`. Check the license rules of any directory before submitting there.
