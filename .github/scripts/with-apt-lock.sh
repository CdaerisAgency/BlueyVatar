#!/usr/bin/env bash
# Usage: bash .github/scripts/with-apt-lock.sh COMMAND [ARGS...]
#
# Runs COMMAND while holding a host-wide lock, for steps that install system packages (apt-get, or
# `playwright install --with-deps`, which calls apt-get through sudo). The self-hosted runners run several
# runner processes on one persistent machine, so two jobs could run apt-get at once and one failed with
# "Could not get lock /var/lib/apt/lists/lock". The lock path is the same for every runner process on the
# machine, so these steps take turns. It works the same on GitHub-hosted runners, where nothing else holds it.
#
# The lock only orders CI jobs. A system apt run (apt-daily, unattended-upgrades) can still hold the apt
# locks, so when COMMAND fails with "Could not get lock" it is retried a few times.
#
# Settings (environment): CI_APT_LOCK (lock file, default /var/lock/ci-apt.lock), CI_APT_LOCK_WAIT (seconds
# to wait for the lock, default 300), CI_APT_RETRIES (extra attempts after a lock error, default 3),
# CI_APT_RETRY_DELAY (seconds between attempts, default 20).
set -euo pipefail

if [ "$#" -eq 0 ]; then
  echo "usage: $0 COMMAND [ARGS...]" >&2
  exit 2
fi

lock="${CI_APT_LOCK:-/var/lock/ci-apt.lock}"
wait_s="${CI_APT_LOCK_WAIT:-300}"
retries="${CI_APT_RETRIES:-3}"
delay="${CI_APT_RETRY_DELAY:-20}"

# Create the lock file once, writable by every user. Open it read-only afterwards, without O_CREAT, so a
# runner user that does not own the file can still lock it (fs.protected_regular refuses O_CREAT on another
# user's file in a sticky directory such as /var/lock).
if [ ! -e "$lock" ]; then
  (umask 000 && : >>"$lock") 2>/dev/null || true
fi
exec 9<"$lock"

echo "Waiting up to ${wait_s}s for $lock"
if ! flock -w "$wait_s" 9; then
  echo "::error::Timed out after ${wait_s}s waiting for $lock (another job is installing system packages)."
  exit 1
fi
echo "Holding $lock"

log="$(mktemp)"
trap 'rm -f "$log"' EXIT

attempt=0
while :; do
  attempt=$((attempt + 1))
  status=0
  # 9<&- keeps fd 9 out of COMMAND, so nothing it starts can hold the lock after this script exits.
  "$@" 9<&- 2>&1 | tee "$log" || status=$?
  if [ "$status" -eq 0 ]; then
    exit 0
  fi
  if [ "$attempt" -gt "$retries" ] || ! grep -q 'Could not get lock' "$log"; then
    exit "$status"
  fi
  echo "::warning::Another apt process holds the apt lock (attempt $attempt failed). Retrying in ${delay}s."
  sleep "$delay"
done
