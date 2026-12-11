### Fixed
- Staging pages all name the staging host in their canonical link and Open Graph URL. Pages built ahead of time (home, docs, privacy, policy, changelog, accessibility, robots.txt, and the changelog feed) named the production host before (#419).

### Changed
- Staging responses carry `X-Robots-Tag: noindex`, so search engines keep staging out of their results. Production is unchanged (#419).
