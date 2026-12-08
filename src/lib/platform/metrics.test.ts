import assert from "node:assert/strict";
import test from "node:test";
import { metricInfo } from "./metrics.ts";

test("two temperature sensors get two different names", () => {
  assert.equal(metricInfo("bme680_temperature").label, "Air temperature (BME680)");
  assert.equal(metricInfo("sht45_temperature").label, "Air temperature (SHT45)");
  assert.equal(metricInfo("sht45_relative_humidity").label, "Humidity (SHT45)");
  assert.equal(metricInfo("bme680_relative_humidity").label, "Humidity (BME680)");
});

test("a name with no sensor in front, and the globe sensor, keep their plain names", () => {
  assert.equal(metricInfo("temp_c").label, "Air temperature");
  assert.equal(metricInfo("globe_temperature").label, "Globe temperature");
  assert.equal(metricInfo("sht45_globe_temperature").label, "Globe temperature (SHT45)");
});

test("the TMP117 is the globe thermometer", () => {
  assert.equal(metricInfo("tmp117_temperature").label, "Air temperature (Globe Temperature)");
});
