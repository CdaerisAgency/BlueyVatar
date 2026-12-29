# Admin accounts

Admins sign in to `/admin` with their own email, password, and authenticator code. Accounts live in the `admin_accounts` table (migration `0053_admin_accounts.sql`). They replace the Fly variables `ADMIN_DIDS` and `ADMIN_TOTP_SECRET`, which nothing reads any more.

## Roles and access

- `owner` and `admin` are the two roles. Owners always see the child-safety queue. Admins see it only when an owner sets their child-safety flag. `MODERATION_CHILD_SAFETY_DIDS` is no longer read, so remove it from the Fly secrets with the others.
- Only owners add or remove admins, change roles, set child-safety access, reset another admin's authenticator, and send setup links.
- The last active owner cannot be removed or demoted. Pending invites do not count as owners.
- Every admin can change their own password, make new recovery codes, and sign out everywhere on the Profile page.

## Invites and setup links

- An owner adds an admin on the Admins page with an email and a role. The invitee gets an emailed link, sent with `RESEND_API_KEY` and `EMAIL_FROM`. The link is valid for 24 hours and works once.
- The same link is shown once on screen to the inviting owner, so the invite still works if the email is lost or fails to send.
- The invitee sets a password, scans the authenticator QR code, enters a first code, and sees 10 recovery codes once.
- An owner can revoke an open invite. The invite's password and candidate secret are cleared when it is revoked or used.
- A setup link is the same kind of link as an invite. An owner creates one with **Reset authenticator** on the Admins page. The link is emailed to the admin and shown once to the owner.

## Authenticator reset by an owner

- **Reset authenticator** clears the admin's authenticator and recovery codes, ends their sessions and any sign-in in progress, and issues a 24-hour setup link.
- The admin cannot sign in until they use that link. A sign-in attempt before then gets a message to use the setup link an owner sent. Each such attempt counts as a failed sign-in.
- Owners cannot reset their own authenticator in the app. Another owner resets it, or the operator runs `reset-owner` from the command line.
- The reset takes effect immediately. If the admin cannot receive the setup link, they stay locked out until an owner sends a new one.

## Password reset

- A reset link is valid for one hour and works once. It is emailed only to an account that has an authenticator.
- Finishing the reset needs the admin's current authenticator code or an unused recovery code. Email access alone cannot take over an account.
- The reset ends the admin's sessions. An admin with no authenticator gets no reset link and needs a setup link from an owner.
- The forgot-password page gives the same answer for every email, so it does not show which emails have accounts.

## Sign-in and sessions

- Sign-in has two steps: email and password, then a six-digit authenticator code or a recovery code. An admin with no authenticator cannot finish sign-in until an owner sends a setup link.
- The sign-in step must finish within 5 minutes.
- A signed-in session expires after 30 minutes. A new sign-in in a browser ends that browser's previous admin session.
- Sensitive owner actions (changing roles, child-safety access, resetting an authenticator, removing an admin, creating an invite, revoking an invite) need a code from the last 5 minutes.
- Making new recovery codes needs a current authenticator code or an unused recovery code. The old codes stop working.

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

Five wrong passwords lock that email's sign-in for 15 minutes. Anyone who knows an admin's email can trigger that lock. The lock stops password guessing, so an admin locked out this way waits 15 minutes or asks an owner, who can check the account from the Admins page.

## Rollout

1. Deploy. Migration `0053` runs in the delivery release command. It ends every existing admin session, because old sessions were keyed by DID.
2. Right away, create the first owner. Until an owner exists, nobody can reach `/admin`:

   ```sh
   fly ssh console -a blueyvatar-web -C "node tools/migrate/admin-emergency.mjs create-owner you@example.com"
   ```

   The command prints a sign-up link once. Open it within 24 hours and finish setup.
3. After the first owner signs in, remove the old secrets (`ADMIN_DIDS`, `ADMIN_TOTP_SECRET`) from the web app and from any other Fly app that still has them.
4. Check `MODERATION_DIGEST_TO`. When it is set, the moderation digest goes to those addresses. When it is unset, the digest goes to every active owner with an email on file, in the order the accounts were created.

## Emergency commands

`tools/migrate/admin-emergency.mjs` runs inside the production container. It uses the `pg` package and `DATABASE_URL` that the container already has. Each run writes an `admin_emergency` row to the admin audit log.

- `create-owner <email>` creates an owner invite. It works only while no active owner exists. It prints a sign-up link valid for 24 hours.
- `reset-owner <email>` works on an active owner. It clears that owner's authenticator and recovery codes, ends their sessions, revokes their open invites, and prints a 24-hour setup link. The owner sets a new password and a new authenticator on that link.

```sh
fly ssh console -a blueyvatar-web -C "node tools/migrate/admin-emergency.mjs reset-owner you@example.com"
```

The printed link is the only copy. It appears on the operator's terminal and is not stored in plain text or logged. Close the terminal after using it.

## Recovery paths

- A lost phone, recovery codes still in hand: sign in with a recovery code, then make new codes on the Profile page.
- A lost phone and no recovery codes: another owner resets the authenticator from the Admins page and sends the setup link.
- A lost password, authenticator still working: request a reset from the sign-in page. The reset needs the authenticator code or a recovery code.
- An owner who cannot sign in and has no other owner to help: the operator runs `reset-owner` for that owner.
- No active owner: the operator runs `create-owner`.
- Unknown: whether the email provider delivers setup and reset links to every mailbox. Check the owner's Resend logs when a link does not arrive, and share the on-screen link instead.
