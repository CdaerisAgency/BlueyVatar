# Mirroring the repo on Tangled (v1)

Checked: December 4, 2026. Scope: issue #214. Sources are Tangled's published docs at https://tangled.org/docs/ and their markdown source in the Tangled monorepo (https://tangled.org/tangled.org/core), read at commit `1c137ac8e4a8897d09ec3e6f241c567bc5c038bc` (committed December 4, 2026, UTC). Paths below such as `docs/.../quick-start.md` are inside that repo, under `docs/src/content/docs/`. Also checked: the Tangled blog index at https://tangled.org/blog/ (19 posts through December 1, 2026; none is about mirroring, importing, object format, hosted limits or host keys, judged by titles and summaries, plus the full text of "The federated code forge", October 30, 2026). `tangled.sh` redirects to `tangled.org`. Where the docs say nothing, this file says "Unknown" or "no published answer".

## Decision

- Tangled documents no pull mirror from GitHub. Its importer is documented as a copy, and whether it keeps syncing afterward is Unknown. So GitHub pushes to Tangled: `.github/workflows/tangled-mirror.yml` pushes `main` and all tags on every push to `main`, every tag push, and on manual runs.
- GitHub stays canonical. The Tangled repo is a read-only mirror: nobody pushes to it directly, and pull requests and issues stay on GitHub.
- The workflow does nothing until the owner sets the secret and variable in [Mirror setup](#mirror-setup), so it is safe to merge first.

## Findings

### Pull mirroring from GitHub: no published feature

- The importer "copies a repository's Git history, branches, and tags from another host into a new repository". It takes a public Git URL or a GitHub authorization. Issues, pull requests, and other forge data are not imported. Source: [Importing repositories](https://tangled.org/docs/guides/importing/) (`guides/importing.md`).
- Neither the importer page nor [Migrating from GitHub](https://tangled.org/docs/migrating-from-github/) says the importer keeps syncing after the copy. The GitHub guide says you can revoke the importer's GitHub access once repositories are imported. Whether an import keeps following its source: Unknown, no published answer.
- For keeping two hosts in step, Tangled's own guide shows one local remote with two push URLs (GitHub first, then `git@tangled.org:<handle>/<repo>`), so every `git push` goes to both. Source: [Migrating from GitHub, "Pushing to GitHub and Tangled"](https://tangled.org/docs/migrating-from-github/). That depends on each person's local setup, so this repo uses a CI push instead.
- The monorepo contains a `knotmirror` service. The docs describe it as a Tangled component that fetches packs from knots and syncs from each repo's `org.tangled.git.refs` record. It is part of Tangled's own infrastructure, and the docs describe no use of it for external hosts such as GitHub. Sources: `knots/index.md` (peer table) and `reference/records.md`.

### Push over SSH

- **Remote URL.** Repos hosted by Tangled use the SSH host `tangled.org`, for example `git@tangled.org:alice.tngl.sh/my-project`. A self-hosted knot uses its own hostname, for example `git@knot.example.com:alice.tngl.sh/my-project`. Source: [Quick start, "Push"](https://tangled.org/docs/quick-start/).
- **Other URL forms.** A knot also serves each repo by DID: `git@knot.example.com:did:plc:alice/proj` or `git@knot.example.com:did:plc:repoxyz`. The DID form keeps working after a rename. A trailing `.git` works only on the name form. Source: [Identifiers and Git URLs, "Clone URLs"](https://tangled.org/docs/reference/identifiers/).
- **Port.** The knot's built-in SSH server listens on port 2222 by default. If a knot does not listen on 22, use `ssh://git@knot.example.com:2222/...`. Sources: Identifiers and Git URLs; [Knot configuration, `server.ssh_listen_addr`](https://tangled.org/docs/reference/knot-config/). On December 4, 2026, `tangled.org` answered SSH on port 22 (see [Host key](#host-key)).
- **Knots.** A new repo is hosted by Tangled unless the owner picks a self-hosted knot. Source: [Quick start, "Create a repository"](https://tangled.org/docs/quick-start/). The name of the hosted knot is not published.
- **Key registration.** A push authenticates with an SSH public key published in the pushing account's PDS. You add it under **Settings → Keys → Add SSH key** (`/settings/keys/new`). The troubleshooting page calls the same screen **Settings → SSH Keys**. Sources: [Quick start, "Add an SSH key"](https://tangled.org/docs/quick-start/); [Troubleshooting, "Push rejected"](https://tangled.org/docs/troubleshooting/). The example key type is ed25519. The full list of accepted key types: Unknown, no published answer.
- **Who may push.** Only the repo owner and collaborators. The owner adds collaborators under **Settings → Access**. Source: [Access and collaborators](https://tangled.org/docs/guides/access/).
- **No deploy keys.** The docs describe no per-repository deploy key or machine key. A key belongs to an account and grants push to every repo that account owns or collaborates on. Source: Access and collaborators. That is why the owner steps below suggest a dedicated account.
- **Key cache.** The knot caches each account's keys for about an hour, so a newly added or removed key can take that long to take effect. Sources: Access and collaborators; Knot configuration, `keyfill.ttl_secs` (default 3600).
- **Several keys.** If the client offers the wrong key first, use `IdentitiesOnly yes`. Source: Troubleshooting. The workflow sets it.
- **Reserved refs.** Knots refuse pushes to `refs/cobs/*`, `refs/cob-checkpoints/*`, `refs/hidden/*` and `refs/atproto/*`. Source: Identifiers and Git URLs, "Reserved refs". The workflow pushes only `refs/heads/main` and `refs/tags/*`.
- **Force pushes.** Whether the knot accepts or refuses force pushes: Unknown, no published answer. The workflow never force pushes (see [Workflow behavior](#workflow-behavior)).

### Object format (SHA-1 or SHA-256): check before the first push

- New repos on a knot use SHA-256 by default. "A SHA-256 repository can't push to or fetch from a SHA-1 one." Repos migrated from the old Go knot keep SHA-1. Source: [Identifiers and Git URLs, "Git object format"](https://tangled.org/docs/reference/identifiers/); also `knots/index.md` and [Run a knot](https://tangled.org/docs/self-hosting/knot/), which tells self-hosters who mirror from GitHub to set `git.object_format = "sha1"` before creating the first repo.
- GitHub repos, including this one, are SHA-1. A mirror on a SHA-256 repo will not work.
- Which format the knot hosted by Tangled uses for new repos: Unknown, no published answer.
- The knot's import code records the source repo's object format (`knot2/crates/knot-xrpc/src/imports.rs`). This suggests an import from GitHub produces a SHA-1 repo, but the docs do not say so and this was not tested. Treat it as unverified.
- Step 3 of the owner steps checks the format before the first run. The check was tried on December 4, 2026 against `https://tangled.org/tangled.org/core` (a repo migrated from the Go knot) and printed `object-format=sha1`.

### Size and rate limits

The only published numbers are defaults for a self-hosted knot. The limits on the knot hosted by Tangled: Unknown, no published answer.

| Setting (self-hosted default) | Value | Source |
| --- | --- | --- |
| `server.ssh_max_pack_bytes`, largest pack in one SSH push | 8 GiB | Knot configuration |
| `xrpc.import_max_pack_bytes`, importer pack size | 256 MiB | Knot configuration |
| `server.ssh_max_inflight_per_peer`, concurrent SSH git operations per client address | 4 | Knot configuration |
| `server.listen_rate_limit_per_second` / burst, per client IP | 50 / 200 | Knot configuration |

A push over the size limit fails with `knot: push exceeds configured size limit`. Source: Troubleshooting. This repo's mirror pushes are small after the first one, and the workflow runs one push at a time.

### Host key

- Tangled publishes no SSH host key or fingerprint for `tangled.org`. The docs only tell knot operators to compare `ssh-keyscan -t ed25519 <knot>` against the fingerprint their users already have. Sources: searched all pages under `docs/src/content/docs/` for "host key", "fingerprint" and "known_hosts" (the only fingerprint mentions are about commit signing and knot migration); [Golang to Rust knot migration guide, "Checking that it worked"](https://tangled.org/docs/upgrading/knot-2/).
- Observed, not published: on December 4, 2026, `ssh-keyscan -t ed25519 tangled.org` returned the server banner `SSH-2.0-russh_0.61.2` on port 22 and an ed25519 key with fingerprint `SHA256:fLyp6ivr5HqmGI8yJiPYstTiJa2AXF/RAa9kF/ur1xo`. This is one observation from one network. Confirm it through a Tangled channel before pinning it.

## Workflow behavior

File: `.github/workflows/tangled-mirror.yml`.

- **Triggers.** Push to `main`, push of any tag, and manual runs (Actions tab, "Tangled mirror", "Run workflow").
- **Skips cleanly.** If the `TANGLED_SSH_KEY` secret or the `TANGLED_REMOTE` variable is empty, the job prints a notice and ends with success. No other step runs.
- **What it pushes.** `main` (from `origin/main`) and every tag, with explicit refspecs. Other branches are never pushed. A tag-triggered run also pushes the current `main`, which is harmless.
- **Checkout.** `actions/checkout@v7` with `fetch-depth: 0`, so all history and tags are present, and `persist-credentials: false`, since the job never writes to GitHub.
- **Permissions.** `contents: read` only.
- **Concurrency.** One group, `tangled-mirror`, with `cancel-in-progress: false`. Pushes never overlap and a running push is never cut off. A later run pushes the latest state, so it covers any run it replaced in the queue.
- **Runner.** `ubuntu-latest`, as in `publish-npm.yml`, the other push-triggered workflow that holds a secret. The private key lives only on a throwaway VM, written under `$RUNNER_TEMP` with mode 600 and deleted at the end.
- **Host key.** If the optional `TANGLED_KNOWN_HOSTS` variable is set, its lines are the only trusted host keys. If not, the job runs `ssh-keyscan` each time and warns. That trusts whatever key answers on first use in every run (TOFU), so it detects no change of key across runs. Pinning is strongly recommended. SSH runs with `StrictHostKeyChecking=yes`, `IdentitiesOnly=yes` and `BatchMode=yes`.
- **Remote formats.** `git@host:owner/repo` (port 22) and `ssh://git@host:port/owner/repo` (for self-hosted knots on port 2222). Anything else fails with an error.
- **No force.** The push uses neither `--force` nor `--force-with-lease`. GitHub's `main` only moves forward, so each push is a fast-forward. A rejection means Tangled diverged from GitHub (someone pushed there, or GitHub history was rewritten) and should stop for a person to look at. `--force-with-lease` would add nothing: the fresh clone has no remote-tracking ref for Tangled, so it has no expected value to check against. Tags are also pushed without force, so a moved tag fails the run and a tag deleted on GitHub stays on Tangled until removed by hand.

## Mirror setup

Owner steps, in order. Nothing here has been done yet. This depends on making the GitHub repo public (separate issue), since a public mirror of a private repo would publish the code.

1. **Choose the account and knot.** Options: the BlueyVatar service account, the owner's own handle, or a new account used only for the mirror. Because Tangled has no deploy keys, the CI key can push to every repo its account can push to. A dedicated account that owns only the mirror, or that is added as a collaborator on it, keeps that exposure small. For the knot, the default hosted by Tangled needs no server. A self-hosted knot gives control over the object format and limits but means running a server ([Run a knot](https://tangled.org/docs/self-hosting/knot/)).
2. **Create the repo on Tangled.** Sign in with the chosen account. Either use the [importer](https://tangled.org/repo/migrate) from the public GitHub URL (`https://github.com/CdaerisAgency/BlueyVatar.git`), or create an empty repo at https://tangled.org/repo/new with default branch `main`. Set the description to say it is a read-only mirror and that issues and pull requests go to GitHub, with the GitHub URL.
Steps 3 and 4 use bash syntax: run them in Git Bash on Windows.

3. **Check the object format.** From any machine with git, run `GIT_TRACE_PACKET=1 git ls-remote https://<knot-host>/<handle>/<repo> 2>&1 | grep -o 'object-format=[a-z0-9]*'` (for the hosted knot, use the HTTPS clone URL the repo page shows). `sha1` is required. If it shows `sha256`, delete the repo and try the other creation method in step 2, or a knot set to `sha1`. If it prints nothing, first run `git ls-remote <same URL>` on its own: if that succeeds, the server advertised no format, which git treats as SHA-1. If it fails, fix access first, because a failed connection also prints nothing.
4. **Generate a key for the mirror** on a trusted machine, with no passphrase so CI can use it: `ssh-keygen -t ed25519 -N "" -C "blueyvatar-tangled-mirror" -f tangled-mirror`. Use it for nothing else.
5. **Add the public key on Tangled.** As the pushing account, paste `tangled-mirror.pub` into **Settings → Keys → Add SSH key**. If the pushing account is not the repo owner, add it under the repo's **Settings → Access** as a collaborator.
6. **Store the private key.** Save the contents of `tangled-mirror` in Infisical `prod` (for example as `TANGLED_SSH_KEY`), then add it as the GitHub repository secret `TANGLED_SSH_KEY` (Settings → Secrets and variables → Actions → Secrets). Delete the local key files afterward.
7. **Set the variables** (Settings → Secrets and variables → Actions → Variables):
   - `TANGLED_REMOTE`: the SSH push URL shown on the Tangled repo page, for example `git@tangled.org:<handle>/<repo>`.
   - `TANGLED_KNOWN_HOSTS` (recommended): the knot's host key line, for example `tangled.org ssh-ed25519 AAAA...`. Get it with `ssh-keyscan -t ed25519 tangled.org` (add `-p 2222` and use `[host]:2222` for a knot on that port), compare its fingerprint (`ssh-keygen -lf <file>`) with one obtained through a Tangled channel or with the observation in [Host key](#host-key), then paste the line.
8. **Trigger.** Wait about an hour after step 5 for the knot's key cache. Then run the workflow by hand (Actions → Tangled mirror → Run workflow) and check that `main` and the tags appear on Tangled. Every later push to `main` or new tag mirrors on its own.
9. **Link it.** Add the Tangled repo URL to the README (issue #214) and, if wanted, the `/integrations` page (#155).

To turn the mirror off, delete the `TANGLED_REMOTE` variable or the `TANGLED_SSH_KEY` secret. To rotate the key, repeat steps 4 to 6 and remove the old key on Tangled.
