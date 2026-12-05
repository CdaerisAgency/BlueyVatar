### Fixed
- CI no longer fails at random when two jobs on the same self-hosted runner machine install system packages at once ("Could not get lock /var/lib/apt/lists/lock"). Steps that run `apt-get` or `playwright install --with-deps` now wait their turn on a shared lock and retry when a system apt run holds the apt lock.
