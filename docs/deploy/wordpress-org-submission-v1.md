# WordPress.org submission (v1)

How to list the plugin in `integrations/wordpress` in the wordpress.org plugin directory and release new versions to it. Tracked in issue #202. Install, settings, and how the plugin works are in [wordpress-v1.md](../integrations/wordpress-v1.md).

The owner submits from their own wordpress.org account. Everything else is in the repository:

| Item | Location |
| --- | --- |
| Directory readme | `integrations/wordpress/readme.txt` |
| Files left out of the release | `integrations/wordpress/.distignore` (`tests/`, `.wordpress-org/`) |
| Icons and banners | `integrations/wordpress/.wordpress-org/`, made by `python3 -I tools/make-wporg-assets.py` |
| Build and SVN deploy | `.github/workflows/wordpress-org-release.yml` |

Facts below come from the wordpress.org [Detailed Plugin Guidelines](https://developer.wordpress.org/plugins/wordpress-org/detailed-plugin-guidelines/), [How Your Readme.txt Works](https://developer.wordpress.org/plugins/wordpress-org/how-your-readme-txt-works/), [Common issues](https://developer.wordpress.org/plugins/wordpress-org/common-issues/), [Plugin Assets](https://developer.wordpress.org/plugins/wordpress-org/plugin-assets/), [Planning, Submitting, and Maintaining Plugins](https://developer.wordpress.org/plugins/wordpress-org/planning-submitting-and-maintaining-plugins/), [Using Subversion](https://developer.wordpress.org/plugins/wordpress-org/how-to-use-subversion/), and the [Plugin Check](https://github.com/WordPress/plugin-check) source, read on 2026-12-04.

## License

The plugin stays Apache-2.0. Guideline 1 says "any GPL-compatible license is acceptable" and strongly recommends "GPLv2 or later". The [FSF license list](https://www.gnu.org/licenses/license-list.html#apache2) says Apache-2.0 is compatible with GPLv3 and not with GPLv2. The readme page and Common issues ask for "GPLv2 (or later)" compatibility. No wordpress.org page names Apache-2.0. Our reading, which no page confirms, is that Apache-2.0 qualifies through the "or later" option (GPLv3). Precedent supports it: Site Kit by Google (`License: Apache License 2.0`) and Web Stories (`License: Apache-2.0`) are in the directory today. Plugin Check normalizes `Apache-2.0` to `Apache2`, which is on its GPL-compatible list, so the header passes. If the Plugin Review Team still asks for a change, that is an owner decision; reply to them before changing anything.

## Before you submit

1. **Choose the account.** Sign in or register at [login.wordpress.org](https://login.wordpress.org/). The account that submits owns the plugin and receives review mail, so use one the project can keep long term. Turning on two-factor authentication in the profile is a good idea. Whether wordpress.org requires it for plugin committers is not stated on the pages read for this guide (Unknown).
2. **Set the contributor.** In `integrations/wordpress/readme.txt`, replace `OWNER_WPORG_USERNAME` with that wordpress.org username (case sensitive). Add other usernames, comma separated, if more people will commit.
3. **Test on the current WordPress.** The readme says `Tested up to: 7.1` because 7.1 is the current release and Plugin Check fails a lower value. That line is a claim: install the plugin on WordPress 7.1, leave a comment while signed in and one while signed out, and confirm both avatars load from the delivery host. Change the line if 7.1 is no longer current when you submit.
4. **Take screenshots.** The readme lists two. Save them as PNG in `integrations/wordpress/.wordpress-org/`:
   - `screenshot-1.png`: Settings, Discussion, scrolled to the BlueyVatar avatars section.
   - `screenshot-2.png`: a post with a few comments showing BlueyVatar avatars (one person with a profile, one with the default style).
   Use a test site with no real personal data in view. File names must be lowercase, and each screenshot matches one numbered line under Screenshots in `readme.txt` (Plugin Assets page).
5. **Terms of use link.** Guideline 6 prefers a link to the service's terms of use in the readme. BlueyVatar has no published terms page yet (only `docs/legal/terms-draft-v1.md`), so the readme links the privacy page and content policy. Add a terms link to the "External services" section once a terms page is live.
6. **Build the zip.** Open Actions, "WordPress.org release", and click "Run workflow" on `main`. A manual run builds and checks the plugin but never deploys. Download the `blueyvatar-avatars-<version>` artifact and unzip it once to get `blueyvatar-avatars-<version>.zip` (GitHub wraps artifacts in a zip). It contains a `blueyvatar-avatars/` folder without tests or directory assets.
7. **Optional: run Plugin Check.** Install the [Plugin Check](https://wordpress.org/plugins/plugin-check/) plugin on a test site, install the zip, and run it on BlueyVatar Avatars. The review team runs the same tool. It was not run for this preparation (no PHP or WordPress was available), so treat its findings as new information.

## Submit

1. Go to [wordpress.org/plugins/developers/add](https://wordpress.org/plugins/developers/add/) while signed in.
2. Upload the zip and accept the terms shown there.
3. Check the slug shown on the confirmation page. Plugin Check says the initial slug is generated from the plugin name, so it should be `blueyvatar-avatars`, which matches the text domain. The handbook says "Your plugin URL cannot be changed after you submit it", so stop and check before you upload if anything about the name changed. Whether the review team can still change it on request is Unknown.

## Review

1. The review team writes to the account email. The handbook asks you to allow `plugins@wordpress.org` in your mail client so its messages are not filtered.
2. Reply to the same thread. To send a fixed version, make the change in this repository through a pull request, rebuild the zip with a manual workflow run, and send it the way the review mail asks. The handbook pages read for this guide do not describe the re-upload step (Unknown), so follow the mail.
3. Expect questions on the external service. The readme's "External services" section states what is sent, when, and where. Point the reviewer to it.

## After approval: SVN and releases

After approval wordpress.org emails the Subversion details. The repository is `https://plugins.svn.wordpress.org/blueyvatar-avatars/` with `trunk/`, `tags/`, and `assets/` (assets sit beside `trunk`, per the Plugin Assets page). The workflow fills all three; you do not need an SVN client.

1. **SVN password.** The Using Subversion page says you can set an SVN-specific password in your wordpress.org Account Settings. Your SVN username is your wordpress.org username (case sensitive), not your email.
2. **Repository secrets.** In GitHub, Settings, Secrets and variables, Actions, add `WPORG_SVN_USERNAME` (your wordpress.org username) and `WPORG_SVN_PASSWORD` (the SVN password). Keep the SVN password only there and in Infisical.
3. **Bump the version** in a pull request: `Version` in `integrations/wordpress/blueyvatar-avatars.php`, `Stable tag` in `readme.txt`, and a `= x.y.z =` entry under Changelog (and Upgrade Notice if useful). The workflow fails when these disagree.
4. **Tag the merge commit** on `main` and push the tag:

   ```sh
   git tag wordpress-v0.1.0
   git push origin wordpress-v0.1.0
   ```

   The first release after approval uses the version already in the files (0.1.0), so the first tag is `wordpress-v0.1.0`.
5. **What the workflow does on a tag:** checks that the tag, the header `Version`, and the `Stable tag` match; copies the plugin without `.distignore` entries to `build/blueyvatar-avatars`; lints it and runs the PHP unit test; uploads the zip as an artifact; then, when both secrets exist, runs [10up/action-wordpress-plugin-deploy](https://github.com/10up/action-wordpress-plugin-deploy) 2.3.0 (pinned by commit). That action copies the build to SVN `trunk`, copies `.wordpress-org/` to SVN `assets`, and copies `trunk` to `tags/<version>` in one commit. If a tag already exists in SVN it skips the commit. Without the secrets the run builds the zip, shows a notice, and skips the deploy.
6. **Assets only.** Icons, banners, and screenshots go to SVN `assets` with each tagged release. The action skips a version that already exists in SVN, so an asset change waits for the next version tag.

## Regenerating the icons and banners

Run `python3 -I tools/make-wporg-assets.py` from the repository root (needs Pillow). It scales `apps/web/public/logo.jpg` down, never up, and uses the brand colors from `apps/web/app/tokens.css`. The title font is the first one found of Georgia Bold or DejaVu Serif Bold, so output can differ slightly between machines. Commit the PNGs.
