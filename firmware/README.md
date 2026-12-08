# Firmware

The software that runs on the stations and gateways, kept next to the site that receives their data. The flasher on the site
(`public/flash-wizard/`) ships the compiled results.

| Folder | What | Becomes |
|---|---|---|
| `atomlite/esp32-atomlite-arduino-base-littlefs/` | The M5Stack Atom Lite (ESP32) station sketch. Listens on USB for the flasher's `IOTWX_CONFIG` message, validates it, saves it and applies it | `public/flash-wizard/firmware/mesonet_esp32*.bin` (4 files) |
| `atomlite/library/IoTwx/` | The Atom Lite's library: Wi-Fi/Ethernet, time, LED, and the MQTT connection (upstream: `NCAR/esp32-atomlite-arduino-iotwx`) | compiled into the sketch |
| `rp2040/adafruit-rp2040featherRFM/` | The Adafruit Feather RP2040 + LoRa radio station sketch. It has no network: it sends LoRa packets to a Pi | `public/flash-wizard/firmware/mesonet_rp2040.uf2` |
| `pi-gateway/` | The Raspberry Pi that receives the LoRa packets and sends them to the site over HTTPS with a station API key (`pi_lora.py`, `http_forward.py`; MQTT is still supported) | runs as the `lora-gateway` service on the Pi |

Checked on 2026-12-04: the Atom Lite and RP2040 files the flasher serves are byte-for-byte the build output of the first and third
folders above (SHA-256 compared), built from the `-littlefs` sketch, not from the sketch called `esp32-atomlite-arduino-base.ino`.

**Not copied on purpose:** `esp32-atomlite-arduino-base.ino` (a test sketch with a hardcoded Wi-Fi name and password, which ignores the
flasher's settings), the `-web` variant, and all build output.

## What changed here compared with the original repositories

Everything is optional: a device with none of the new settings behaves exactly as before.

- **Atom Lite sketch and library:** MQTT over secure websockets (`wss://host:443/mqtt`) with a broker login, using the MQTT client built
  into the ESP32 core. New settings `iotwx_mq_ws`, `iotwx_mq_tls`, `iotwx_mq_path`, `iotwx_mq_user`, `iotwx_mq_pwd`. Each board also gets a
  client name of its own (`esp32-<chip id>`, it used to be `esp32` for every board). Fixes: a missing stored setting no longer returns
  garbage, a password is never printed on the serial port, and the message buffer cannot overflow. **Wi-Fi only**: Ethernet/PoE stays on
  plain MQTT. **Not yet compiled or run on a board** (see below).
- **Atom Lite, HTTPS upload (the default the flasher now offers):** instead of a broker, the board sends each cycle's readings in one
  request, `POST https://<site>/api/ingest` with the station key in `x-api-key` and `{"values":{"bme680_temperature":23.4,...}}` (metric
  name = last two parts of the sensor path, as the MQTT bridge names them; the site stamps the time). The site's certificate is always
  checked against the core's authorities (so the clock is awaited first), the key is never printed, and a 401 is reported as "flash the
  board again". New optional settings `iotwx_up` (`https`), `iotwx_up_host`, `iotwx_up_path`, `iotwx_up_key`; all absent = as before. Wi-Fi
  only. Uses ESP-IDF's `esp_http_client`. The library also prints the DNS servers the network gave it and tests three lookups
  after joining Wi-Fi (a diagnosis aid; remove when the DNS question is closed). Every cycle also reports `wifi_rssi` (Wi-Fi signal
  strength), so a station with no sensor attached still reports, and the board measures once right after boot, then every publish
  interval. **Compiled, and run on an Atom Lite on 2026-12-04 over a phone hotspot: the site accepted the upload.** Not seen working on
  a network whose DNS refuses the board (see the one that failed lookups during testing).
- **Pi gateway:** `mqtt_setup.py` reads `transport`, `ws_path`, `tls`, `username` and `keepalive` from `pi_config.json`; the password comes
  from the service's environment (`/etc/lora-gateway.env`). Tested against a real broker with this site's settings; unit tests in
  `test_mqtt_setup.py` (`python -m unittest test_mqtt_setup`, needs `paho-mqtt==2.1.0`).
- **RP2040:** unchanged. It does not use MQTT.
- **The flasher form** (`public/flash-wizard/index.html`, `flash.html`) has a connection type (plain / secure websocket), the web path and
  the broker login. Test: `npm run e2e:flasher-broker`.

The broker these connect to is described in `docs/MQTT.md`.

## Building the Atom Lite firmware

1. Arduino IDE with the **esp32 by Espressif** boards package (the build was made with 3.3.x) and the libraries the sketch includes
   (Adafruit BME680 / MS8607 / PM25 AQI / LTR390 / SHT4x / HDC302x, Sensirion SCD4x, DFRobot Ozone, SparkFun Qwiic Relay, RG15Arduino,
   EspSoftwareSerial, FastLED, ArduinoJson, MQTT (256dpi), NTPClient, M5-Ethernet).
2. Copy `atomlite/library/IoTwx/` over `Documents/Arduino/libraries/IoTwx/` (keep a backup of the old one first).
3. Open `atomlite/esp32-atomlite-arduino-base-littlefs/esp32-atomlite-arduino-base-littlefs.ino`. Board: **M5Stack-ATOM**. Press **Verify**.
4. Fix any compile error first (this code has been written against the ESP32 core's headers but not built yet).
5. **Sketch > Export Compiled Binary.** From the `build/esp32.esp32.m5stack_atom/` folder copy these four files over the same-named files in
   `public/flash-wizard/firmware/`:

   | Build output | Shipped as |
   |---|---|
   | `*.ino.bin` | `mesonet_esp32.bin` |
   | `*.ino.bootloader.bin` | `mesonet_esp32_bootloader.bin` |
   | `*.ino.partitions.bin` | `mesonet_esp32_partitions.bin` |
   | `boot_app0.bin` | `mesonet_esp32_boot_app0.bin` |
6. Run `npm run e2e:flasher` against a running site, then commit the four files.

## Secrets

Nothing in this folder holds a Wi-Fi password, a broker password or a key, and nothing should. Settings are entered in the flasher and
stored on the device. Never commit a sketch with a test configuration inside it.
