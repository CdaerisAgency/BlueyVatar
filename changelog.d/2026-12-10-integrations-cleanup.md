### Fixed
- `@blueyvatar/avatar`: `avatarUrl` treats an empty `did` or `handle` as absent, so an empty string no longer stands in for the identity option that was set.
- Forum plugins (Flarum, NodeBB, phpBB, WordPress, Discourse) now accept and reject the same base URLs and trim email addresses the way JavaScript does, including non-breaking spaces and byte-order marks.
