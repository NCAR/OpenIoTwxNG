#!/usr/bin/env bash
# Set up a Linux computer to lend spare time to an OpenIoTwx community compute project.
#
#   sudo ./install-linux.sh https://compute.your-community.org/openiotwx  <your account key>
#
# The account key comes from the project's website (never put it in a file you share). If you leave it out, you are asked for it
# without it being shown. What this does, in order:
#   1. installs the BOINC client and Podman (Debian/Ubuntu: apt, Fedora/RHEL: dnf)
#   2. lets the BOINC user run Podman without being root (rootless)
#   3. builds the forecast runner image from this folder's files
#   4. tells BOINC to join the project
# Nothing here opens a network port. The forecast runner has no network access at all.
set -euo pipefail

PROJECT_URL="${1:-}"
ACCOUNT_KEY="${2:-${BOINC_ACCOUNT_KEY:-}}"
IMAGE="${CREDIT_RUNNER_IMAGE:-localhost/openiotwx-credit-runner}"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
FED="$(cd "$HERE/.." && pwd)"

say() { printf '\n== %s\n' "$*"; }
die() { printf 'Stopped: %s\n' "$*" >&2; exit 1; }

[ "$(id -u)" -eq 0 ] || die "run this with sudo, like:  sudo $0 <project address> <account key>"
case "$PROJECT_URL" in https://*) ;; *) die "the project address must start with https://  (you gave: ${PROJECT_URL:-nothing})" ;; esac
if [ -z "$ACCOUNT_KEY" ]; then
  [ -t 0 ] || die "no account key given (pass it as the second argument, or set BOINC_ACCOUNT_KEY)"
  read -rsp "Account key (not shown): " ACCOUNT_KEY; echo
fi
[ -n "$ACCOUNT_KEY" ] || die "the account key is empty"

say "1/4 Installing BOINC and Podman"
if command -v apt-get >/dev/null 2>&1; then
  apt-get update -y && apt-get install -y boinc-client podman uidmap
elif command -v dnf >/dev/null 2>&1; then
  dnf install -y boinc-client podman shadow-utils
else
  die "this script knows apt (Debian, Ubuntu) and dnf (Fedora, RHEL). Install boinc-client and podman yourself, then run steps 2-4 by hand (see README.md)."
fi

say "2/4 Letting BOINC use Podman without being root"
BOINC_USER="$(getent passwd boinc >/dev/null && echo boinc || echo "${SUDO_USER:-root}")"
[ "$BOINC_USER" != "root" ] || die "could not find the 'boinc' user. Is the BOINC client installed?"
grep -q "^$BOINC_USER:" /etc/subuid || usermod --add-subuids 200000-265535 "$BOINC_USER"
grep -q "^$BOINC_USER:" /etc/subgid || usermod --add-subgids 200000-265535 "$BOINC_USER"

say "3/4 Building the forecast runner (this takes a minute)"
BOINC_HOME="$(getent passwd "$BOINC_USER" | cut -d: -f6)"
sudo -u "$BOINC_USER" env HOME="$BOINC_HOME" podman build -t "$IMAGE" -f "$HERE/Containerfile" "$FED"
sudo -u "$BOINC_USER" env HOME="$BOINC_HOME" podman run --rm --network=none "$IMAGE" --help >/dev/null 2>&1 || true

say "4/4 Joining the project"
systemctl enable --now boinc-client
sleep 3
# the key is given to boinccmd on its own command line for a moment; on a shared computer, run this on a quiet machine
boinccmd --project_attach "$PROJECT_URL" "$ACCOUNT_KEY"
unset ACCOUNT_KEY
cat <<DONE

Done. BOINC will now ask the project for work when your computer is idle.
  - Check on it:   boinccmd --get_tasks      (or the BOINC Manager, if you installed it)
  - Limit it:      the BOINC Manager's "Computing preferences" (CPU share, hours, memory)
  - Stop for good: boinccmd --project $PROJECT_URL detach
DONE
