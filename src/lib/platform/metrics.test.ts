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

test("each variable of the RP2040 station gets a readable name and a sensor group", async () => {
  const { sensorGroup } = await import("./metrics.ts");
  assert.equal(metricInfo("bme680_altitude").label, "Altitude (from pressure) (BME680)");
  assert.equal(metricInfo("pmsa003i_partcount_03um").label, "Particles over 0.3 µm (PMSA003I)");
  assert.equal(metricInfo("pmsa003i_pm25_env").label, "PM2.5 (outdoor air) (PMSA003I)");
  assert.equal(metricInfo("scd40_co2").label, "CO₂ (SCD40)");
  assert.equal(metricInfo("station_uptime_min").label, "Station uptime");
  assert.equal(metricInfo("gbt_ws_mrt").label, "Mean radiant temperature (station)");
  assert.equal(sensorGroup("bme680_pressure").id, "bme680");
  assert.equal(sensorGroup("pmsa003i_pm10_env").id, "pmsa003i");
  assert.equal(sensorGroup("station_i2c_recoveries").label, "Station health");
  assert.equal(sensorGroup("temp_c").id, "other");
});
