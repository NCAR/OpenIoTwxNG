#!/bin/bash
# One-command installer for the OpenIoTwx Raspberry Pi gateway.
#
#   curl -fsSL https://openiotwx.k8s.ucar.edu/pi-gateway/install.sh -o install.sh && bash install.sh
#
# What it does, in order:
#   1. downloads the gateway code from the site into ~/openiotwx-gateway
#   2. points the start-up files at your own account (they were written for an account called "ncar")
#   3. the first time only: asks for a name for this Pi and the API key of the station its readings are for, and saves them
#      (the key goes in /etc/lora-gateway.env, readable by root only, never in a file in your folder)
#   4. installs the service, so the gateway starts by itself at every boot, and starts it
#
# Run it again any time to get newer code. Your name and key are kept.
set -euo pipefail

SITE="${IOTWX_SITE:-https://openiotwx.k8s.ucar.edu}"
SITE="${SITE%/}"
DIR="$HOME/openiotwx-gateway"
# Where the gateway files are fetched from (the site serves them; GitHub has the same files). Readings always go to $SITE.
FILES_BASE="${IOTWX_FILES:-$SITE/pi-gateway}"
FILES_BASE="${FILES_BASE%/}"
ENV_FILE=/etc/lora-gateway.env
FILES=(pi_lora.py mqtt_setup.py http_forward.py requirements.txt setup_and_run.sh lora-gateway.service font5x8.bin)

if [ "$(id -u)" -eq 0 ]; then
  echo "Run this as your normal Pi user, not as root (it asks for sudo itself when it needs it)." >&2
  exit 1
fi
command -v curl >/dev/null || { sudo apt update && sudo apt install -y curl; }

echo "== 1/4 Downloading the gateway from $FILES_BASE"
mkdir -p "$DIR"
for f in "${FILES[@]}"; do
  curl -fsS "$FILES_BASE/$f" -o "$DIR/$f"
  case "$f" in *.bin) ;; *) sed -i 's/\r$//' "$DIR/$f" ;; esac # Windows line endings would break the shell scripts and the service file
done
chmod +x "$DIR/setup_and_run.sh"

echo "== 2/4 Setting it up for the account '$USER'"
sed -i "s#/home/ncar/mesonet-siparcs25/edge-servers#$DIR#g; s#^User=ncar\$#User=$USER#; s#^Group=ncar\$#Group=$USER#" \
  "$DIR/setup_and_run.sh" "$DIR/lora-gateway.service"

ask() { # ask "question" "default" -> prints the answer
  local a
  read -r -p "$1 [$2]: " a </dev/tty
  echo "${a:-$2}"
}

if [ -f "$DIR/pi_config.json" ] && grep -q '"http"' "$DIR/pi_config.json" && sudo test -f "$ENV_FILE"; then
  echo "== 3/4 Keeping your name and key from last time"
else
  echo "== 3/4 Who is this Pi, and which station are its readings for?"
  echo "   Register the station on the site first, open its page, press New API key and copy it."
  echo "   The key is not shown as you type it."
  EDGE_ID="$(ask 'Name for this Pi (letters, digits, - . _)' "$(hostname)")"
  read -r -s -p "Station API key (starts with iotwx_): " API_KEY </dev/tty
  echo
  re='^[A-Za-z0-9._-]{1,40}$'
  [[ "$EDGE_ID" =~ $re ]] || { echo "The name may only have letters, digits and - . _" >&2; exit 1; }
  kre='^iotwx_[A-Za-z0-9_-]{16,80}$'
  [[ "$API_KEY" =~ $kre ]] || { echo "That does not look like a station API key (it starts with iotwx_ and has no spaces)." >&2; exit 1; }
  cat > "$DIR/pi_config.json" <<EOF
{
  "http": {
    "url": "$SITE/api/ingest/gateway"
  },
  "radio": {
    "edge_id": "$EDGE_ID",
    "rcv_timeout": 0.5,
    "pong_duration": 3.0,
    "pong_initial_delay_max": 1.5,
    "overload_threshold": 0.85,
    "pi_station_midpoint": 5,
    "pi_station_steepness": 1,
    "pi_cpu_weight": 0.4,
    "pi_mem_weight": 0.3,
    "pi_station_weight": 0.3
  }
}
EOF
  printf 'IOTWX_API_KEY=%s\n' "$API_KEY" | sudo install -m 600 -o root -g root /dev/stdin "$ENV_FILE"
fi

# The radio's chip-select pin (GPIO7) must be free for the gateway to use. Current Raspberry Pi OS lets the kernel's SPI driver take it
# (both /dev/spidev0.0 and /dev/spidev0.1 exist), and then the radio fails with "Device or resource busy". Give the kernel one chip
# select (GPIO8) instead. Takes effect after a restart; the old file is kept as config.txt.bak.
REBOOT_NEEDED=0
CONFIG=/boot/firmware/config.txt
[ -f "$CONFIG" ] || CONFIG=/boot/config.txt
if [ -f "$CONFIG" ] && ! grep -q '^dtoverlay=spi0-1cs' "$CONFIG"; then
  echo "== Freeing the radio's chip-select pin in $CONFIG (backup: $CONFIG.bak)"
  sudo cp "$CONFIG" "$CONFIG.bak"
  if grep -q '^dtparam=spi=on' "$CONFIG"; then
    sudo sed -i 's/^dtparam=spi=on/dtoverlay=spi0-1cs/' "$CONFIG"
  else
    echo 'dtoverlay=spi0-1cs' | sudo tee -a "$CONFIG" >/dev/null
  fi
  REBOOT_NEEDED=1
fi

echo "== 4/4 Installing the service and starting it (the first start takes a few minutes)"
sudo cp "$DIR/lora-gateway.service" /etc/systemd/system/lora-gateway.service
sudo systemctl daemon-reload
sudo systemctl enable lora-gateway
sudo systemctl restart lora-gateway
echo
echo "Done. Check it:    systemctl status lora-gateway"
echo "Watch it live:     journalctl -u lora-gateway -f"
if [ "$REBOOT_NEEDED" = 1 ]; then
  echo
  echo "One setting changed that needs a restart of the Pi. Run:   sudo reboot"
  echo "Wait a minute, sign in again, and the gateway starts by itself."
fi
