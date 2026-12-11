### Added
- The phpBB extension has two settings in its Administration Control Panel page: maximum rating (G, PG, R, or X, sent as `r=`) and always showing the default image (sent as `f=y`). A new migration adds them with the defaults G and off.

### Changed
- The WordPress, phpBB, and Flarum plugins accept a 32-character MD5 hash in their avatar URL builders, as the shared test vectors do. Email addresses are still hashed with SHA-256.
