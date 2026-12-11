# BlueyVatar avatars for Discourse

A Discourse plugin that fetches member avatars from a BlueyVatar delivery host instead of Gravatar. It adds a visible admin setting, so nobody needs the Rails console or `app.yml`.

This plugin is not affiliated with Gravatar or Discourse. It was written from the Discourse source and has not been run against a live forum yet. Try it on a staging forum first.

## What it does

Discourse downloads each member's Gravatar once, on the server, and stores it as an upload. This plugin changes the address of that one download:

```
https://www.gravatar.com/avatar/{md5}.png?s={size}&d=404&reset_cache={token}
becomes
https://img.blueyvatar.com/avatar/{md5}.png?s={size}&d=404&reset_cache={token}
```

BlueyVatar answers `/avatar/{md5}.png` the same way it answers a Gravatar request (see [hashing](../../docs/api/hashing-v1.md#md5-for-legacy-clients) and [differences from Gravatar](../../docs/api/gravatar-differences-v2.md)). A member with no BlueyVatar avatar gets a 404 and keeps the Discourse letter avatar.

The manual alternative is in [docs/integrations/discourse-v1.md](../../docs/integrations/discourse-v1.md). Use one or the other, not both.

## Settings

Admin, Settings, search for `blueyvatar`.

| Setting | Default | Meaning |
| --- | --- | --- |
| `blueyvatar_avatars_enabled` | off | Turns the plugin on. |
| `blueyvatar_base_url` | `https://img.blueyvatar.com` | The delivery host. Must be `https://`, a host name, an optional port, and an optional path, with no query or fragment. Change it only if you self-host. |
| `blueyvatar_default_image` | `404` | What to fetch when a member has no BlueyVatar avatar. `404` keeps the Discourse letter avatar. Any other style (`mp`, `identicon`, `monsterid`, `wavatar`, `retro`, `robohash`, `pagan`, `blank`) is downloaded and stored as that member's avatar, so it replaces the letter avatar. |

## Install

Follow the standard Discourse plugin install for a Docker forum.

1. Edit `containers/app.yml` and add the plugin repository to the `hooks` section:

   ```yaml
   hooks:
     after_code:
       - exec:
           cd: $home/plugins
           cmd:
             - git clone https://github.com/CdaerisAgency/BlueyVatar.git blueyvatar-repo
             - ln -s blueyvatar-repo/integrations/discourse discourse-blueyvatar
   ```

   Discourse loads a plugin from a folder under `plugins/`, and this plugin lives in a subfolder of the BlueyVatar repository, so the example clones the repository and links the subfolder. If you prefer, copy `integrations/discourse` into `plugins/discourse-blueyvatar` yourself.

2. Rebuild:

   ```sh
   cd /var/discourse
   ./launcher rebuild app
   ```

3. In Admin, Settings, search for `blueyvatar`, check the base URL, and turn on `blueyvatar_avatars_enabled`.

Each member verifies their email on BlueyVatar once. Discourse sends an MD5 hash, and BlueyVatar answers MD5 only for emails verified after MD5 support was added.

## Check it worked

Ask a test member with a verified BlueyVatar email to refresh their avatar from their Discourse preferences, then open their profile. Turn on `verbose_upload_logging` to see the download address in the Rails log.

## Limits

- Discourse stores each avatar once. Turning the plugin on does not rewrite avatars already stored, and later changes a member makes on BlueyVatar show only after that member refreshes their avatar on your forum.
- A forum downloads every avatar from one server. BlueyVatar's limits can change. If your forum is large, contact support about a limit for your site.
- The Discourse settings `gravatar_enabled` and `automatically_download_gravatars` must stay on, because the plugin changes the Gravatar download and does not add a new one.
- The plugin does not change the label Discourse shows for the Gravatar option (`gravatar_name`) or its link (`gravatar_login_url`).

## How it works and why

Discourse builds the request in `UserAvatar#download_gravatar!` from the hidden site setting `gravatar_base_url`, and sends it through `FileHelper.download` with `tmp_file_name: "gravatar"` and `follow_redirect: true`. The plugin could have written to `gravatar_base_url`, as the manual guide does. It instead prepends a small module to `FileHelper.download` (`lib/discourse_blueyvatar/file_helper_patch.rb`) that rewrites only that request while the plugin is enabled. This gives three things the setting alone cannot:

- The default image setting works, because the plugin can change `d=404`.
- Nothing is written to a core setting, so turning the plugin off puts Gravatar back with nothing to restore, and a `DISCOURSE_GRAVATAR_BASE_URL` value in `app.yml` does not conflict.
- The rewrite is a pure function (`lib/discourse_blueyvatar/url_rewriter.rb`) with its own spec.

The prepend is narrow. It acts only when `tmp_file_name` is `"gravatar"` and the URL starts with `https://{gravatar_base_url}/avatar/`. Every other download is passed through unchanged. The plugin does not fetch anything itself, so Discourse's own download checks still apply.

If a later Discourse release renames `download_gravatar!` or changes its arguments, the plugin stops rewriting and Discourse falls back to Gravatar. The specs in `spec/lib/avatar_download_spec.rb` catch that.

### Sources

- `UserAvatar#download_gravatar!`: https://github.com/discourse/discourse/blob/main/app/models/user_avatar.rb
- `FileHelper.download`: https://github.com/discourse/discourse/blob/main/lib/file_helper.rb
- `gravatar_base_url` (hidden, default `www.gravatar.com`): https://github.com/discourse/discourse/blob/main/config/site_settings.yml
- Plugin API (`enabled_site_setting`, `after_initialize`, `reloadable_patch`): https://github.com/discourse/discourse/blob/main/lib/plugin/instance.rb
- Site setting `regex` and `regex_error` options: https://github.com/discourse/discourse/blob/main/lib/site_settings/type_supervisor.rb
- Core spec used as the model for `avatar_download_spec.rb`: https://github.com/discourse/discourse/blob/main/spec/models/user_avatar_spec.rb

I did not find Discourse documentation that lists an official avatar-provider hook, so the plugin uses the source as the reference. Treat the `meta.discourse.org` plugin guides as the place to check conventions before you publish this plugin.

## Tests

The specs follow Discourse plugin conventions (`spec/` inside the plugin, run by the Discourse test runner). They need a Discourse development checkout. From that checkout, with this folder linked at `plugins/discourse-blueyvatar`:

```sh
LOAD_PLUGINS=1 bin/rspec plugins/discourse-blueyvatar/spec
```

## License

Apache License 2.0, the same as the WordPress plugin. See `LICENSE`.
