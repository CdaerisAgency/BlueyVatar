# Admin accounts

Admins sign in to `/admin` with their own email, password, and authenticator code. Accounts live in the `admin_accounts` table (migration `0053_admin_accounts.sql`). They replace the Fly variables `ADMIN_DIDS` and `ADMIN_TOTP_SECRET`, which nothing reads any more.

## Roles and access

- `owner` and `admin` are the two roles. Owners always see the child-safety queue. Admins see it only when an owner sets their child-safety flag. `MODERATION_CHILD_SAFETY_DIDS` is no longer read, so remove it from the Fly secrets with the others.
- Only owners add or remove admins, change roles, set child-safety access, and reset another admin's authenticator.
- The last active owner cannot be removed or demoted. Pending invites do not count as owners.
- Each admin can change their own password and regenerate their own recovery codes on the Profile page.

## Invites and sign-in links

- An owner adds an admin on the Admins page with an email and a role. The invitee gets an emailed link, sent with `RESEND_API_KEY` and `EMAIL_FROM`. The link is valid for 24 hours.
- The same link is shown once on screen to the inviting owner, so the invite still works if the email is lost or fails to send.
- The invitee sets a password, scans the authenticator QR code, enters a first code, and sees 10 recovery codes once.
- An invite link works once. An owner can revoke an open invite.
- A password reset link is valid for one hour and works once. A reset ends the admin's sessions. It does not clear the authenticator.

## Sign-in and sessions

- Sign-in has two steps: email and password, then a six-digit authenticator code or a recovery code. An admin with no authenticator is sent to set one up.
- The sign-in step must finish within 5 minutes.
- A signed-in session expires after 30 minutes.
- Sensitive owner actions (changing roles, child-safety access, resetting an authenticator, removing an admin) need a code from the last 5 minutes.

## Rate limits and lockouts

These come from `apps/web/lib/rate-limit.ts`:

| Bucket | Limit | Window |
| --- | --- | --- |
| `adminLogin.account` | 10 attempts | 10 minutes |
| `adminLogin.ip` | 20 attempts | 10 minutes |
| `adminFail.account` | 5 wrong passwords or codes (lockout) | 15 minutes |
| `adminFail.ip` | 10 wrong passwords or codes (lockout) | 15 minutes |
| `adminReset.account` | 3 reset requests | 1 hour |
| `adminReset.ip` | 10 reset requests | 1 hour |
| `adminAction.account`, `adminAction.ip` | 120 and 240 admin actions | 10 minutes |

## Rollout

1. Deploy. Migration `0053` runs in the delivery release command. It ends every existing admin session, because old sessions were keyed by DID.
2. Right away, create the first owner. Until an owner exists, nobody can reach `/admin`:

   ```sh
   fly ssh console -a blueyvatar-web -C "node tools/migrate/admin-emergency.mjs create-owner you@example.com"
   ```

   The command prints a sign-up link once. Open it within 24 hours and finish setup.
3. After the first owner signs in, remove the old secrets (`ADMIN_DIDS`, `ADMIN_TOTP_SECRET`) from the web app and from any other Fly app that still has them.
4. Check `MODERATION_DIGEST_TO`. When it is set, the moderation digest goes there. When it is unset, the digest goes to the first active owner with an email on file.

## Emergency commands

`tools/migrate/admin-emergency.mjs` runs inside the production container. It uses the `pg` package and `DATABASE_URL` that the container already has. Each run writes an `admin_emergency` row to the admin audit log.

- `create-owner <email>` creates an owner invite. It works only while no active owner exists. It prints a sign-up link valid for 24 hours.
- `reset-owner <email>` works on an active owner. It clears that owner's authenticator and recovery codes, ends their sessions, and prints a password reset link valid for one hour. After the password step, the owner sets up a new authenticator.

```sh
fly ssh console -a blueyvatar-web -C "node tools/migrate/admin-emergency.mjs reset-owner you@example.com"
```

The printed link is the only copy. It appears on the operator's terminal and is not stored in plain text or logged. Close the terminal after using it.

## Recovery paths

- A lost phone: sign in with one of the 10 recovery codes. The authenticator itself cannot be changed from the Profile page. Another owner resets it from the Admins page, which makes the admin set up a new one at the next sign-in.
- A lost password: request a reset from the sign-in page, or have an owner send a new invite.
- An owner who cannot sign in: another owner cannot reset their authenticator from the Admins page, so the operator runs `reset-owner` for that owner.
- No active owner: the operator runs `create-owner`.
