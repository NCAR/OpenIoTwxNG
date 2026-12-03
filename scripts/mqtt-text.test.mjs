import assert from "node:assert/strict";
import { test } from "node:test";
import { parseAtomText } from "./mqtt-text.mjs";

const msg = (sensor, m, t = "1764000000") => `device: m5atom/esp32/aabbffee\nsensor: ${sensor}\nm: ${m}\nt: ${t}\n`;

test("an Atom Lite message becomes the gateway shape", () => {
  assert.deepEqual(parseAtomText(msg("grove/i2c/bme680/temperature", "23.400000")), {
    station_id: "m5atom/esp32/aabbffee",
    sensor: "bme680",
    measurement: "temperature",
    reading_value: 23.4,
    timestamp: 1764000000,
  });
});

test("the sensor name and the measurement are the last two parts of the path", () => {
  const r = parseAtomText(msg("grove/i2c/ws302/speed", "3.5"));
  assert.equal(r.sensor, "ws302");
  assert.equal(r.measurement, "speed");
  assert.equal(parseAtomText(msg("bme680/voc", "1")).sensor, "bme680");
});

test("a clock that has not been set leaves the time to the server", () => {
  assert.equal("timestamp" in parseAtomText(msg("grove/i2c/sht4x/humidity", "40", "12345")), false);
  assert.equal("timestamp" in parseAtomText(msg("grove/i2c/sht4x/humidity", "40", "nope")), false);
});

test("Windows line endings and extra spaces are fine", () => {
  const r = parseAtomText("device:  a/b \r\nsensor:  grove/i2c/ltr390/uvs\r\nm:  7\r\nt: 1764000000\r\n");
  assert.equal(r.station_id, "a/b");
  assert.equal(r.reading_value, 7);
});

test("anything else is refused", () => {
  assert.equal(parseAtomText(""), null);
  assert.equal(parseAtomText('{"key":"x","values":{"t":1}}'), null);
  assert.equal(parseAtomText(msg("grove/i2c/bme680/temperature", "nan")), null);
  assert.equal(parseAtomText(msg("grove/i2c/bme680/temperature", "")), null);
  assert.equal(parseAtomText(msg("temperature", "5")), null);
  assert.equal(parseAtomText("sensor: a/b/c\nm: 1\n"), null);
});
