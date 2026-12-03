# MQTT: stations that publish instead of upload

Two kinds of stations speak MQTT:

- the **Atom Lite** (ESP32, firmware `NCAR/esp32-atomlite-arduino-iotwx`) over Wi-Fi or Ethernet;
- the **RP2040 + Raspberry Pi**: the RP2040 only sends radio (LoRa) packets, and the **Pi** (`pi_lora.py`, in the mesonet repository's `edge-servers/`) publishes them.

```
Atom Lite ──TLS 8883──┐
                      ├─► broker (Mosquitto) ──► bridge ──► app /api/ingest/bulk ──► database
Pi gateway ─TLS 8883──┘     logins + ACL          checks every station again
```

The broker, the bridge and the certificate are `deploy/k8s/components/mqtt`. Locally, `docker compose --profile mqtt up -d`
starts a simpler broker (`deploy/mosquitto`, plain port 1883, one shared `stations` login) for development.

## What is protected

| Risk | How |
|---|---|
| Someone reads or alters readings on the way | TLS on the public port (8883). The plain port (1883) exists only inside the cluster, for the bridge |
| Anyone publishes | No anonymous access. Every station and Pi has its own login (`scripts/mqtt-account.mjs`) |
| A stolen password is used for another station | An Atom Lite login may publish only to `sensors/<its own name>`. A Pi login may publish to `sensors/#` (it speaks for its radio stations) |
| A device reads other stations' data | Only the bridge's login may read. Logins that subscribe receive nothing |
| Fake readings for a station nobody registered | The bridge sends the device id to the app, which drops it unless a station with that gateway id exists |
| Passwords in git | The broker holds only hashes; the two files live in the vault |

Not covered: the password sits on the device itself (anyone who holds the board can read it, so a lost board's login should
be removed); the RP2040-to-Pi radio link is not encrypted by us; and a station's id is not a secret, so a leaked login of
station A can still send fake readings **for A** until the login is removed.

## Adding a station

1. **Make a login:** `npm run mqtt:account -- atom-01` (a Pi: `-- pi-lab --gateway`). It prints a password once, a password
   line and ACL lines. The password goes on the device; the two lines go into the vault entry `kv/openiotwx/cirrus` as
   additions to `MQTT_PASSWD` (one `name:hash` per line) and `MQTT_ACL`. The broker reloads them within the hour
   (`kubectl --context mlc1 -n openiotwx rollout restart deploy/openiotwx-mqtt` to be immediate).
2. **Register the station on the site** and, on its page under "Raspberry Pi gateway", enter the **device id** (for the Atom
   Lite, the `iotwx_id` in its settings, e.g. `m5atom/esp32/aabbffee`; for a Pi, the station id its radio stations report).
3. **Set the device:** broker `openiotwx-mqtt.k8s.ucar.edu`, port `8883`, topic `sensors/atom-01`, and the login from step 1.
   (The firmware has to support a login and TLS: see "Firmware" below.)

The Atom Lite sends one plain-text message per measurement (`device: …` / `sensor: grove/i2c/bme680/temperature` / `m: 23.4` /
`t: <epoch>`). The bridge reads it as a gateway message: the sensor name is the second-to-last part of the path and the
measurement the last, so the metric becomes `bme680_temperature`, the same naming as a Pi gateway. A clock that was never set
(a time before 2020) is ignored and the server stamps the reading itself.

## Before switching it on (not in the cirrus overlay yet)

The component is complete and tested, but it is **not listed in `deploy/k8s/overlays/cirrus/kustomization.yaml`**. Three
things only the CIRRUS team can answer:

1. **A public TCP address.** The Service uses `cirrus/lb: external` (the counterpart of the mesonet broker's `internal`) and an
   `external-dns` hostname. Is that the right way to get a public port 8883 for our namespace, and may we use the name
   `openiotwx-mqtt.k8s.ucar.edu`?
2. **A certificate for that name.** The `Certificate` uses the `incommon` issuer. That issuer proves names through the web
   ingress; a name that points at a TCP service may need DNS validation instead. How should it be issued?
3. **Firewall.** Does the security group allow inbound 8883 from the internet?

Then add to the vault: `MQTT_PASSWD`, `MQTT_ACL`, `MQTT_BRIDGE_PASSWORD` (the password `mqtt:account -- bridge --bridge` prints) and
`INGEST_BRIDGE_TOKEN` (a long random string), add `../../components/mqtt` to the overlay's `components`, and push.
Everything in the component is at sync-wave 20, after the app, so a slow certificate never holds up a release.

## Firmware

The firmware libraries need small changes before a device can use this door (they currently connect with an empty login and
without TLS, and every Atom Lite uses the client name `esp32`, so two of them on one broker would knock each other off):

- Atom Lite: `IoTwx.cpp` `mqttClient.connect("esp32", "", "")` needs the login, a per-device client name and a TLS client.
- Pi: `pi_lora.py` needs `client.username_pw_set(...)` and `client.tls_set(...)` and the port in `pi_config.json`.

## Testing

`npm run e2e:mqtt` starts a real Mosquitto in Docker with the deployment's settings file, a throwaway certificate, accounts
made by the same script, and the real bridge in front of a stand-in app. It checks who gets in, what each login may publish
or read, that the Atom Lite's text format arrives as a gateway message, and that junk is dropped. Needs Docker and `openssl`.
