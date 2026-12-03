/**
 * Reads the plain-text message the Atom Lite firmware publishes (NCAR/esp32-atomlite-arduino-iotwx, publishMQTTMeasurement):
 *
 *   device: m5atom/esp32/aabbffee
 *   sensor: grove/i2c/bme680/temperature
 *   m: 23.400000
 *   t: 1764000000
 *
 * One measurement per message. The result is the same shape the Raspberry Pi gateway publishes, so the rest of the
 * pipeline (the station is found by the gateway id its owner entered on the station page) needs no change:
 *   {station_id, sensor, measurement, reading_value, timestamp?}
 *
 * Returns null for anything that is not such a message.
 */
const LINE = /^\s*([a-z]+)\s*:\s*(.*?)\s*$/i;

// Before the board has the time from the network its clock counts from zero, which would file a reading in 1970.
// Anything before 2020 is left out, so the server stamps the reading with the time it arrived.
const MIN_EPOCH = 1_577_836_800;

export function parseAtomText(text) {
  const fields = {};
  for (const line of String(text).split(/\r?\n/)) {
    const m = LINE.exec(line);
    if (m) fields[m[1].toLowerCase()] = m[2];
  }
  const device = fields.device;
  const path = (fields.sensor ?? "").split("/").filter(Boolean);
  const value = Number(fields.m);
  if (!device || path.length < 2 || fields.m === undefined || fields.m === "" || !Number.isFinite(value)) return null;
  const out = {
    station_id: device,
    sensor: path[path.length - 2],
    measurement: path[path.length - 1],
    reading_value: value,
  };
  const t = Number(fields.t);
  if (Number.isFinite(t) && t >= MIN_EPOCH) out.timestamp = t;
  return out;
}
