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
2. **Register the station on the site** and, on its page under "Raspberry Pi gateway", enter the **device id** (for the Atom
   Lite, the `iotwx_id` in its settings, e.g. `m5atom/esp32/aabbffee`; for a Pi, the station id its radio stations report).
3. **Set the device:** `wss://openiotwx.k8s.ucar.edu/mqtt` (host `openiotwx.k8s.ucar.edu`, port 443, path `/mqtt`), topic
   `sensors/atom-01`, and the login from step 1. (The firmware has to support this: see "Firmware" below.)

The Atom Lite sends one plain-text message per measurement (`device: …` / `sensor: grove/i2c/bme680/temperature` / `m: 23.4` /
`t: <epoch>`). The bridge reads it as a gateway message: the sensor name is the second-to-last part of the path and the
measurement the last, so the metric becomes `bme680_temperature`, the same naming as a Pi gateway. A clock that was never set
(a time before 2020) is ignored and the server stamps the reading itself.

## Switching it on (not in the cirrus overlay yet)

The component is built and tested but **not listed in `deploy/k8s/overlays/cirrus/kustomization.yaml`**. Nothing from the
CIRRUS team is needed any more. To switch it on:

1. Put four values in the vault entry `kv/openiotwx/cirrus`: `MQTT_PASSWD`, `MQTT_ACL` and `MQTT_BRIDGE_PASSWORD` (made with
   `npm run mqtt:account -- bridge --bridge`; the bridge's own line goes into the two files like any other), and
   `INGEST_BRIDGE_TOKEN` (a long random string).
2. Add `../../components/mqtt` to the overlay's `components`, and push.

Everything in the component is at sync-wave 20, after the app, so a missing vault value only leaves the broker waiting: a
release of the app is never held up by it. Check it from outside with a station's login before trusting it (the websocket
upgrade through the ingress is the one part that cannot be tested on a laptop).

## Firmware

The firmware libraries need small changes before a device can use this door. Today they connect to a TCP broker with an
empty login, and every Atom Lite uses the client name `esp32` (two on one broker would knock each other off):

- **Pi:** `pi_lora.py` uses the Python MQTT library, which supports websockets directly: `mqtt.Client(transport="websockets")`,
  `ws_set_options(path="/mqtt")`, `tls_set()`, `username_pw_set(...)` and port 443 in `pi_config.json`.
- **Atom Lite:** the library `IoTwx.cpp` uses `arduino-mqtt`, which has no websocket transport. The ESP32 system software
  includes an MQTT client (`esp_mqtt_client`) that does support `wss://`; moving the library to it is the larger change.
  Alternatively the board can upload over plain HTTPS with its station key (the sketch already includes the HTTPS client), which
  needs no broker at all.

## Testing

`npm run e2e:mqtt` starts a real Mosquitto in Docker with the deployment's settings file, accounts made by the same script,
and the real bridge in front of a stand-in app. It connects over websockets on `/mqtt` the way a station does and checks who
gets in, what each login may publish or read, that the Atom Lite's text format arrives as a gateway message, and that junk
is dropped. HTTPS is the ingress's job and is not part of this test. Needs Docker.
