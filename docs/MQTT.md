# MQTT: stations that publish instead of upload

Two kinds of stations speak MQTT:

- the **Atom Lite** (ESP32, firmware `NCAR/esp32-atomlite-arduino-iotwx`) over Wi-Fi or Ethernet;
- the **RP2040 + Raspberry Pi**: the RP2040 only sends radio (LoRa) packets, and the **Pi** (`pi_lora.py`, in the mesonet repository's `edge-servers/`) publishes them.

They reach our broker as **MQTT over secure websockets** on the website's own address, `wss://openiotwx.k8s.ucar.edu/mqtt`. That
is ordinary HTTPS traffic through the cluster's web ingress (the CIRRUS team's suggestion): the HTTPS certificate is the
site's own, and no public TCP port or firewall rule is needed.

```
Atom Lite ──wss──┐                        ┌─ (inside the cluster) ─────────────────────────────┐
                 ├─► ingress (HTTPS) ──►  │ broker (Mosquitto, port 9001) ──► bridge ──► app ──► database
Pi gateway ─wss──┘   /mqtt                │   logins + ACL                    checks every station again
                                          └─────────────────────────────────────────────────────┘
```

The broker, the bridge and the ingress path are `deploy/k8s/components/mqtt`. Locally, `docker compose --profile mqtt up -d`
starts a simpler broker (`deploy/mosquitto`, plain port 1883, one shared `stations` login) for development.

> **A Raspberry Pi does not need any of this.** The site's own installer (`/pi-gateway/install.sh`, see `firmware/pi-gateway/install.sh`) sets the Pi up to send
> readings over HTTPS to `/api/ingest/gateway` with a station's API key (`http_forward.py`), the same key a Wi-Fi board uses. That needs no broker login, no
> admin step and no MQTT device id, so anyone can do it for their own station. The MQTT route below stays for Atom Lite devices that publish and for a Pi
> whose `pi_config.json` has an `mqtt` section and no `http` section.

## What is protected

| Risk | How |
|---|---|
| Someone reads or alters readings on the way | HTTPS (the ingress's certificate). The broker's own doors (1883, 9001) have no public address |
| Anyone publishes | No anonymous access. Every station and Pi has its own login (`scripts/mqtt-account.mjs`) |
| A stolen password is used for another station | An Atom Lite login may publish only to `sensors/<its own name>`. A Pi login may publish to `sensors/#` (it speaks for its radio stations) |
| A device reads other stations' data | Only the bridge's login may read. A login that subscribes receives nothing |
| Fake readings for a station nobody registered | The bridge sends the device id to the app, which drops it unless a station with that gateway id exists |
| Passwords in git | The broker holds only hashes; the two files live in the vault |
| One device floods the broker | Message size limit (4 KB), at most 500 connections, and the app rate-limits every station |

Not covered: the password sits on the device itself (anyone who holds the board can read it, so a lost board's login should
be removed); the RP2040-to-Pi radio link is not encrypted by us; and a station's id is not a secret, so a leaked login of
station A can still send fake readings **for A** until the login is removed.

## Adding a station

1. **Make a login:** `npm run mqtt:account -- atom-01` (a Pi: `-- pi-lab --gateway`). It prints a password once, a password
   line and ACL lines. The password goes on the device; the two lines are added to the vault entry `kv/openiotwx/cirrus`:
   `MQTT_PASSWD` (one `name:hash` per line) and `MQTT_ACL`. The broker reads them at start
   (`kubectl --context mlc1 -n openiotwx rollout restart deploy/openiotwx-mqtt` after a change).
2. **Register the station on the site** and, on its page under "MQTT device ID", enter the **device id** (for the Atom
   Lite, the `iotwx_id` in its settings, e.g. `m5atom/esp32/aabbffee`; for a Pi, the station id its radio stations report).
3. **Set the device:** `wss://openiotwx.k8s.ucar.edu/mqtt` (host `openiotwx.k8s.ucar.edu`, port 443, path `/mqtt`), topic
   `sensors/atom-01`, and the login from step 1. (The firmware has to support this: see "Firmware" below.)

The Atom Lite sends one plain-text message per measurement (`device: …` / `sensor: grove/i2c/bme680/temperature` / `m: 23.4` /
`t: <epoch>`). The bridge reads it as a gateway message: the sensor name is the second-to-last part of the path and the
measurement the last, so the metric becomes `bme680_temperature`, the same naming as a Pi gateway. A clock that was never set
(a time before 2020) is ignored and the server stamps the reading itself.

## Switching it on (done on CIRRUS on 2026-12-04)

The component is listed in `deploy/k8s/overlays/cirrus/kustomization.yaml`. Nothing from the CIRRUS team was needed. What it took:

1. Four values in the vault entry `kv/openiotwx/cirrus`: `MQTT_PASSWD`, `MQTT_ACL` and `MQTT_BRIDGE_PASSWORD` (made with
   `npm run mqtt:account -- bridge --bridge`; the bridge's own line goes into the two files like any other), and
   `INGEST_BRIDGE_TOKEN` (a long random string).
2. `../../components/mqtt` in the overlay's `components`, and a push.
3. **A rolling restart of the site, once:** `kubectl --context mlc1 -n openiotwx rollout restart deploy/openiotwx`. The site reads
   the bridge token when its pods start, and the broker's Secret is made after the site (see below), so the first pods start
   without it. Until they are restarted the bridge's log says `app answered 403` and no reading gets through. (Later releases
   need no restart: the Secret then already exists when the new pods start. It is needed again only if the token is changed.)

Everything in the component is at sync-wave 20, after the app, so a missing vault value only leaves the broker waiting: a
release of the app is never held up by it.

Checked on the live site: `wss://openiotwx.k8s.ucar.edu/mqtt` presents the site's certificate, refuses a connection with no login
or a wrong password, accepts a station's login, and a message to a topic outside that login's permission never reaches the
bridge.

## Firmware

The firmware is in `firmware/` (see `firmware/README.md` for the folders, how each becomes the file the flasher ships, and how to
build it). It needed changes before a device could use this door (it connected to a TCP broker with an empty login, and every Atom
Lite used the client name `esp32`, so two on one broker knocked each other off). The changes are optional settings: with none set,
a device behaves exactly as before.

- **Pi (`firmware/pi-gateway/pi_lora.py`)**: a new `mqtt_setup.py` reads `transport` (`websockets`), `ws_path`
  (`/mqtt`), `tls`, `username`, `keepalive` from the `mqtt` section of `pi_config.json`; the password comes from the service's
  environment (`IOTWX_MQTT_PASSWORD`, in `/etc/lora-gateway.env`), not from the file. Tested against a real broker with this
  site's settings: the login works over websockets, a wrong or missing password is refused, and a topic outside the Pi's
  permissions is never delivered. Settings for this site: `broker_ip openiotwx.k8s.ucar.edu`, `broker_port 443`,
  `transport websockets`, `tls true`, `msg_topic_template sensors/{station_id}`.
- **Atom Lite (`firmware/atomlite/`: the `-littlefs` sketch and the `IoTwx` library)**: the library uses `arduino-mqtt`, which has no websocket
  transport, so the new path uses the MQTT client built into the ESP32 core (`esp_mqtt_client`, with `wss://` and the core's
  certificate authorities). New optional settings: `iotwx_mq_ws` (`1`), `iotwx_mq_tls`, `iotwx_mq_path`, `iotwx_mq_user`,
  `iotwx_mq_pwd` (never printed to the serial port); each board also gets a client name of its own. Wi-Fi only: Ethernet/PoE
  stays on plain MQTT. **Written against the core's headers but not yet compiled or run on a board**, so the firmware the flasher
  serves today does not have it yet. The flasher's form (connection type, web path, broker login) is done and tested
  (`npm run e2e:flasher-broker`).

The Atom Lite could instead upload over plain HTTPS with its station key (the sketch already includes the HTTPS client), which
needs no broker at all.

## Testing

`npm run e2e:mqtt` starts a real Mosquitto in Docker with the deployment's settings file, accounts made by the same script,
and the real bridge in front of a stand-in app. It connects over websockets on `/mqtt` the way a station does and checks who
gets in, what each login may publish or read, that the Atom Lite's text format arrives as a gateway message, and that junk
is dropped. HTTPS is the ingress's job and is not part of this test. Needs Docker.
