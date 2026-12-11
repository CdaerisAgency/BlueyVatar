# TOKEN_ENCRYPTION_KEY and sign-outs

`TOKEN_ENCRYPTION_KEY` encrypts the stored OAuth sessions (the link to each person's atproto account) in Postgres. Changing or rotating it on a running environment makes every stored session unreadable. Nobody is signed out of the website itself (the `bv_session` cookie uses `SESSION_SECRET`), but the next time web needs the saved link to the person's account, restore fails. Pages such as `/account/profile` then show "You are signed in to blueyvatar, but the link to your account's home server needs to be renewed" with a Sign in again link, and the server log carries `oauth restore failed` with the error class (never the message or any token).

Plan a key change as a sign-out for everyone: announce it first, change the key on web and indexer together, and expect people to sign in again once. Stored primary emails become unreadable too (see Migrations).

### OAuth request lock

Moved to [OAuth request lock](oauth-lock-v1.md).
