#!/usr/bin/env bash
# Usage: bash .github/scripts/ensure-php.sh
#
# Makes sure the PHP CLI and the mbstring extension are installed. The WordPress plugin test and
# apps/web's lib/wordpress-plugin.test.ts compare PHP email hashes with @blueyvatar/avatar, and the
# plugin lowercases with mb_strtolower when mbstring is loaded (ASCII only without it), so non-ASCII
# vectors match JavaScript only with mbstring. The self-hosted runners keep PHP between jobs, so this
# checks for the extension, not just for the php binary.
set -euo pipefail

if command -v php >/dev/null && php -m | grep -qix mbstring; then
  exit 0
fi
bash .github/scripts/with-apt-lock.sh sh -c 'sudo apt-get -o DPkg::Lock::Timeout=300 update && sudo apt-get -o DPkg::Lock::Timeout=300 install -y php-cli php-mbstring'
php -m | grep -qix mbstring
