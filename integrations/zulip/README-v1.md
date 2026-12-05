# Zulip: configurable Gravatar URL (v1)

Prepared for issue #372. This folder holds a patch for Zulip that lets a server administrator choose the URL Zulip uses to fetch Gravatar images, so a self-hosted Zulip can point at BlueyVatar. Nothing here has been submitted to the Zulip project. Whether to submit it is the owner's decision.

Files:

- `zulip-configurable-gravatar-url.patch`: unified diff, five Zulip files, 22 added lines and 3 removed.
- This README.

## Version read

Zulip `main` at commit [`a33a3a5`](https://github.com/zulip/zulip/commit/a33a3a58753c403ebdc16a9bccdd30c64e17ce90), committed 2026-12-05 02:15 UTC. Every file and line number below refers to that commit. I read the files as text on GitHub. I did not clone, install, or run Zulip, so the patch is not tested against Zulip's test suite. It does apply cleanly to those five files with `patch -p1`, and the patched files compile as Python 3.12.

## Does a setting already exist?

No. Zulip has `ENABLE_GRAVATAR` (on or off) and `GRAVATAR_REALM_OVERRIDE` (on or off per realm), and nothing that sets the Gravatar address. A code search of the Zulip repository for `GRAVATAR_URL` finds no such setting. The address is written into the code in several places, so this deliverable is a patch and not a guide note.

## Where the host is hard-coded

All links are at commit `a33a3a5`.

| File and line | What it does | In the patch |
| --- | --- | --- |
| [`zerver/lib/avatar.py` line 144](https://github.com/zulip/zulip/blob/a33a3a58753c403ebdc16a9bccdd30c64e17ce90/zerver/lib/avatar.py#L144) | Builds the server-side Gravatar URL for users, `/avatar/` redirects, and API output | Changed |
| [`zerver/lib/avatar.py` lines 107 to 112](https://github.com/zulip/zulip/blob/a33a3a58753c403ebdc16a9bccdd30c64e17ce90/zerver/lib/avatar.py#L107-L112) | Returns `None` so the client builds the Gravatar URL itself (`client_gravatar`) | Changed, see below |
| [`zerver/lib/realm_icon.py` line 18](https://github.com/zulip/zulip/blob/a33a3a58753c403ebdc16a9bccdd30c64e17ce90/zerver/lib/realm_icon.py#L18) | Default organization icon | Changed |
| [`zproject/default_settings.py` line 257](https://github.com/zulip/zulip/blob/a33a3a58753c403ebdc16a9bccdd30c64e17ce90/zproject/default_settings.py#L257) | `ENABLE_GRAVATAR` lives here | New `GRAVATAR_URL` added after `GRAVATAR_REALM_OVERRIDE` |
| [`zproject/prod_settings_template.py` line 952](https://github.com/zulip/zulip/blob/a33a3a58753c403ebdc16a9bccdd30c64e17ce90/zproject/prod_settings_template.py#L952) | Documented, commented-out admin setting | New commented-out `GRAVATAR_URL` added |
| [`zerver/lib/avatar_hash.py` line 8](https://github.com/zulip/zulip/blob/a33a3a58753c403ebdc16a9bccdd30c64e17ce90/zerver/lib/avatar_hash.py#L8) | `gravatar_hash` | Two small helpers added next to it |

## What the patch does

- Adds `GRAVATAR_URL`, default `https://secure.gravatar.com/avatar/`. The value is everything before the hash, through `/avatar/`. A missing trailing slash is tolerated.
- With the default value, every URL Zulip builds is byte for byte what it builds today.
- When `GRAVATAR_URL` is set to anything else, the server skips the `client_gravatar` shortcut and sends the full avatar URL. Without this step, the Zulip web app would receive `null` and build a `secure.gravatar.com` URL itself ([`web/src/people.ts` lines 696 to 724](https://github.com/zulip/zulip/blob/a33a3a58753c403ebdc16a9bccdd30c64e17ce90/web/src/people.ts#L696-L724)), and the setting would have no effect in the web app.
- Other server paths that set `client_gravatar` (`zerver/lib/message_cache.py` lines 214 to 290, `zerver/lib/users.py` lines 629 to 705 and 1146 to 1154, `zerver/lib/message.py` line 313) pass it on or force it to false, so none of them returns `null` on its own. I read these call sites but did not trace every caller.
- The two `startswith("https://secure.gravatar.com/")` checks in [`zerver/lib/events.py` (lines 1203 and 1281 to 1283)](https://github.com/zulip/zulip/blob/a33a3a58753c403ebdc16a9bccdd30c64e17ce90/zerver/lib/events.py#L1203) are not changed. A custom URL does not match them, so the full URL is kept, which is the wanted result.

## What the patch does not change

These still name `secure.gravatar.com` at `a33a3a5`. I left them out to keep the first change small. The owner can decide whether to widen it before any upstream submission.

- [`web/src/people.ts` lines 696 to 698, 729 to 730, and 809](https://github.com/zulip/zulip/blob/a33a3a58753c403ebdc16a9bccdd30c64e17ce90/web/src/people.ts#L696): the browser builds a Gravatar URL when it has no avatar URL for a sender it does not know about, and for the test notification in `web/src/message_notifications.ts`. With the patch applied, the normal path uses the server's URL, so this appears only in those fallbacks. Fixing it needs the setting passed to the browser, which touches page parameters.
- [`templates/zerver/app/index.html` line 27](https://github.com/zulip/zulip/blob/a33a3a58753c403ebdc16a9bccdd30c64e17ce90/templates/zerver/app/index.html#L27): a `dns-prefetch` hint for `secure.gravatar.com`, shown whenever `enable_gravatar` is true. It only warms DNS, but it means the browser still looks up the Gravatar host.
- `tools/fetch-contributor-data`: a developer tool for Zulip's own website.
- Tests: Zulip's tests in `zerver/tests/test_upload.py`, `test_event_system.py`, and `web/tests/people.test.cjs` use the default URL and should still pass, but I did not run them. Upstream will want new tests for a custom `GRAVATAR_URL`.
- Medium-size avatars: the browser adds `s=500` only for the `secure.gravatar.com` origin ([`web/src/people.ts` lines 727 to 742](https://github.com/zulip/zulip/blob/a33a3a58753c403ebdc16a9bccdd30c64e17ce90/web/src/people.ts#L727-L742)). With a custom host it falls through to `/avatar/{user_id}/medium?version=N` on the Zulip server. That server endpoint is not read here, so whether it redirects to the custom host is Unknown.

## Hash Zulip uses

Zulip sends an MD5 hash of the lowercased email, with no whitespace trim ([`zerver/lib/avatar_hash.py` line 15](https://github.com/zulip/zulip/blob/a33a3a58753c403ebdc16a9bccdd30c64e17ce90/zerver/lib/avatar_hash.py#L15)): `hashlib.md5(email.lower().encode()).hexdigest()`. The URL looks like `{GRAVATAR_URL}{md5}?d=identicon`, plus `&s=...` for the medium size and `&version=N` appended by `get_gravatar_url`.

Does BlueyVatar accept it? Yes, with limits ([`docs/api/hashing-v1.md`](../../docs/api/hashing-v1.md#md5-for-legacy-clients)):

- `/avatar/{hash}` accepts a 32-character MD5 hash, so the path Zulip builds works.
- An MD5 link answers only if the person verified their email on BlueyVatar after migration 0006. Older links answer to SHA-256 until the email is verified again.
- `d=identicon` and `s` are supported parameters ([`docs/gravatar-parity-matrix-v1.md`](../../docs/gravatar-parity-matrix-v1.md)).
- The extra `version` parameter is not described in the BlueyVatar docs. Unknown whether it is ignored. A live test against `https://img.blueyvatar.com` should confirm it before anyone relies on this.
- The default organization icon hashes the realm's subdomain string, not an email, so BlueyVatar will return the default image for it.

## When the setting has an effect

Zulip only builds Gravatar URLs for people whose avatar source is Gravatar. The organization setting "Default profile pictures for new users" decides this for new accounts, and the default is Jdenticon, not Gravatar ([`zerver/models/realms.py` lines 753 to 762](https://github.com/zulip/zulip/blob/a33a3a58753c403ebdc16a9bccdd30c64e17ce90/zerver/models/realms.py#L753-L762), [help page](https://github.com/zulip/zulip/blob/a33a3a58753c403ebdc16a9bccdd30c64e17ce90/starlight_help/src/content/docs/configure-default-profile-pictures.mdx)). So an administrator needs all of these:

- `ENABLE_GRAVATAR` is `True` (the default).
- The organization's default profile pictures for new users is set to Gravatar, an organization administrator choice under Onboarding in organization settings.
- The person has not uploaded a picture and has Gravatar as their source. I did not read how existing accounts get or change their source, so for people who already have an account this is Unknown.

## How an administrator applies it to a self-hosted Zulip

Zulip's own docs say a production install upgrades by creating a new copy of the code under `/home/zulip/deployments/` ([upgrade guide](https://github.com/zulip/zulip/blob/a33a3a58753c403ebdc16a9bccdd30c64e17ce90/docs/production/upgrade.md)), and that a patched install needs extra care when upgrading ([modify guide](https://github.com/zulip/zulip/blob/a33a3a58753c403ebdc16a9bccdd30c64e17ce90/docs/production/modify.md)). Read both before you start. Back up first.

1. Download `zulip-configurable-gravatar-url.patch` to the server.
2. Check that it applies, as the `zulip` user (`su zulip`), from the current deployment:

   ```sh
   cd /home/zulip/deployments/current
   patch -p1 --dry-run < /path/to/zulip-configurable-gravatar-url.patch
   ```

   Stop here if any hunk fails. The Zulip version differs from `a33a3a5` and the patch needs porting.
3. Apply it with the same command without `--dry-run`.
4. As root, in `/etc/zulip/settings.py`, add:

   ```python
   GRAVATAR_URL = "https://img.blueyvatar.com/avatar/"
   ```

5. Restart, as root:

   ```sh
   su zulip -c '/home/zulip/deployments/current/scripts/restart-server'
   ```

6. Check: set the organization's default profile pictures for new users to Gravatar, create a test user whose email is verified on BlueyVatar, open the Zulip web app as that user, and look at the avatar image address. It should start with the URL above.

Until this is merged upstream, the patch is a local change to the deployment directory. The next upgrade creates a new deployment directory without it (see risks). For a long-lived setup, Zulip documents [maintaining a fork](https://github.com/zulip/zulip/blob/a33a3a58753c403ebdc16a9bccdd30c64e17ce90/docs/production/modify.md) and upgrading from it with `upgrade-zulip-from-git`, which is the better home for this change.

## Prior upstream discussion

Zulip issue [#15123, "Custom Gravatar URL"](https://github.com/zulip/zulip/issues/15123) asked for this and is closed. I read it on 2026-12-04. A maintainer suggested patching `zerver/lib/avatar.py` on a self-hosted server. A later comment from the same maintainer asks whether a project offers third-party Gravatar format URLs as a general feature, and says a one-line fork looks right for a single installation. The same comment says the team is working on replacing Gravatar as the default avatar source (Zulip issue #36522) and expects to keep Gravatar as an option. The requester said they would still like a configuration option. So a submission has a real chance of being declined unless it shows more than one service that uses the format. BlueyVatar and Libravatar are two candidates. The owner decides whether to submit.

## Risks

- **Patch drift on upgrade.** Each upgrade makes a fresh deployment, so the patch must be reapplied every time, and it can stop applying when Zulip changes these files. The `GRAVATAR_URL` line in `/etc/zulip/settings.py` stays, but an unpatched Zulip ignores it and silently falls back to Gravatar. Run the dry run after every upgrade.
- **Partial coverage.** The browser fallbacks and the DNS hint listed above still use `secure.gravatar.com`. A person who wants zero requests to Gravatar will see some.
- **Untested against Zulip's suite.** I did not run Zulip. Treat the patch as a draft until it passes Zulip's tests with new ones added.
- **MD5 and verification.** BlueyVatar answers MD5 only for verified emails. Users who have not verified see the default identicon, which looks like a Gravatar default and may confuse them.
- **Unknown parameters.** The `version` parameter's effect on BlueyVatar is Unknown (see above).
- **Upstream may decline or reshape it.** The Zulip maintainers may prefer a different name, a realm-level option, or passing the URL to the browser. The patch is small enough to rework.

## Upstream pull request draft

Do not post this until the owner decides to submit. Check Zulip's current contributor guide for the required commit message format, test expectations, and any rules on AI-assisted changes before opening anything.

**Title:** `avatar: Make the Gravatar URL configurable.`

**Body:**

> Zulip builds Gravatar URLs with `https://secure.gravatar.com/avatar/` written into `zerver/lib/avatar.py` and `zerver/lib/realm_icon.py`. Self-hosted organizations that use a Gravatar-compatible service, such as a Libravatar server (or any service that answers `/avatar/{md5}`), have no way to point Zulip at it without patching the code.
>
> This adds a `GRAVATAR_URL` setting. It defaults to the current value, so there is no change for existing installs. It holds the URL the MD5 hash is appended to.
>
> When it is set to a non-default value, the server no longer returns `null` for `client_gravatar` clients and sends the full URL instead, because the web app only knows how to build `secure.gravatar.com` URLs.
>
> Not covered here: the browser-side fallbacks in `web/src/people.ts` and the `dns-prefetch` hint in `templates/zerver/app/index.html`. I can follow up if you want the URL passed to the browser through page parameters.
>
> Tests: still to be added (a custom `GRAVATAR_URL` in `avatar_url`, `get_gravatar_url`, and the realm icon URL, plus the `client_gravatar` case).

