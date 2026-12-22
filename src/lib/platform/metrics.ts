import type { MeasureId } from "../wizard/types.ts";

export type MetricInfo = { key: string; label: string; unit: string };

/** What each wizard "measure" turns into on the wire. */
export const MEASURE_METRICS: Record<MeasureId, MetricInfo[]> = {
  air: [
    { key: "temp_c", label: "Air temperature", unit: "°C" },
    { key: "humidity_pct", label: "Humidity", unit: "%" },
    { key: "pressure_hpa", label: "Pressure", unit: "hPa" },
  ],
  rain: [{ key: "rain_mm", label: "Rain", unit: "mm" }],
  wind: [
    { key: "wind_ms", label: "Wind speed", unit: "m/s" },
    { key: "wind_dir_deg", label: "Wind direction", unit: "°" },
  ],
  soil: [
    { key: "soil_moisture_pct", label: "Soil moisture", unit: "%" },
    { key: "soil_temp_c", label: "Soil temperature", unit: "°C" },
  ],
  pm: [
    { key: "pm25_ugm3", label: "PM2.5", unit: "µg/m³" },
    { key: "pm10_ugm3", label: "PM10", unit: "µg/m³" },
  ],
  co2: [{ key: "co2_ppm", label: "CO₂", unit: "ppm" }],
  ozone: [{ key: "o3_ppb", label: "Ozone", unit: "ppb" }],
  sun: [{ key: "uv_index", label: "UV index", unit: "" }],
};

const ALL = Object.values(MEASURE_METRICS).flat();

/**
 * Names the legacy Pi gateway sends, as `<sensor>_<measurement>` (for example `bme680_temperature`).
 * They are matched by the measurement part so any sensor gets a readable label.
 */
const GATEWAY_LABELS: [string, string, string][] = [
  ["globe_temperature", "Globe temperature", "°C"],
  ["globe_humidity", "Globe humidity", "%"],
  ["relative_humidity", "Humidity", "%"],
  ["temperature", "Air temperature", "°C"],
  ["pressure", "Pressure", "hPa"],
  ["co2_concentration", "CO₂", "ppm"],
  ["uv_light", "UV light", ""],
  ["ambient_light", "Ambient light", "lux"],
  ["pm10_standard", "PM1.0", "µg/m³"],
  ["pm25_standard", "PM2.5", "µg/m³"],
  ["pm100_standard", "PM10", "µg/m³"],
  ["rainfall_total", "Rain total", "mm"],
  ["rain_intensity", "Rain intensity", "mm/h"],
  ["gas_resistance", "Gas resistance", "Ω"],
  ["altitude", "Altitude (from pressure)", "m"],
  ["pm10_env", "PM1.0 (outdoor air)", "µg/m³"],
  ["pm25_env", "PM2.5 (outdoor air)", "µg/m³"],
  ["pm100_env", "PM10 (outdoor air)", "µg/m³"],
  ["partcount_03um", "Particles over 0.3 µm", "count"],
  ["partcount_05um", "Particles over 0.5 µm", "count"],
  ["partcount_10um", "Particles over 1 µm", "count"],
  ["partcount_25um", "Particles over 2.5 µm", "count"],
  ["partcount_50um", "Particles over 5 µm", "count"],
  ["partcount_100um", "Particles over 10 µm", "count"],
  ["co2", "CO₂", "ppm"],
  ["uptime_min", "Station uptime", "min"],
  ["i2c_recoveries", "Sensor bus recoveries", "count"],
  ["mrt_avg15", "Avg MRT", "°C"],
  ["gbt_ws_mrt", "Mean radiant temperature (station)", "°C"],
  ["mrt", "Mean radiant temperature", "°C"],
  ["ws", "Wind speed", "m/s"],
  ["wd", "Wind direction", "°"],
];

export function metricInfo(key: string): MetricInfo {
  const known = ALL.find((m) => m.key === key);
  if (known) return known;
  const hit = GATEWAY_LABELS.find(([m]) => key === m || key.endsWith(`_${m}`));
  if (!hit) return { key, label: key, unit: "" };
  // The part before the measurement is the sensor that produced it. Say which one, so two temperature sensors are not both "Air temperature".
  const sensor = key === hit[0] ? "" : key.slice(0, key.length - hit[0].length - 1);
  if (sensor === "station") return { key, label: hit[1], unit: hit[2] }; // the station's own health figures have no sensor to name
  return { key, label: sensor ? `${hit[1]} (${sensorName(sensor)})` : hit[1], unit: hit[2] };
}

/** Which sensor group a variable belongs to, for lists that would otherwise be one long column. */
export function sensorGroup(key: string): { id: string; label: string } {
  const sensor = key.split("_")[0].toLowerCase();
  const names: Record<string, string> = {
    bme680: "BME680: air, pressure, humidity, gas",
    scd40: "SCD40: CO₂, air, humidity",
    pmsa003i: "PMSA003I: dust and particles",
    ws302: "WS302: wind",
    tmp117: "TMP117: globe temperature",
    gbt: "Globe board: mean radiant temperature",
    station: "Station health",
  };
  return names[sensor] ? { id: sensor, label: names[sensor] } : { id: "other", label: "Other variables" };
}

/** "bme680" -> "BME680", "sht45" -> "SHT45", "pa1010d" -> "PA1010D", "plantower" -> "Plantower". */
export function sensorName(sensor: string): string {
  // The TMP117 on these stations sits inside the black globe, so it is the globe thermometer.
  if (sensor.toLowerCase() === "tmp117") return "Globe Temperature";
  const s = sensor.replace(/_/g, " ").trim();
  return /\d/.test(s) ? s.toUpperCase() : s.charAt(0).toUpperCase() + s.slice(1);
}

export function metricsForMeasures(measures: MeasureId[]): string[] {
  return measures.flatMap((id) => MEASURE_METRICS[id]?.map((m) => m.key) ?? []);
}

/** Ingest accepts any metric name of this shape, so new sensors need no schema change. */
export const METRIC_NAME = /^[a-z][a-z0-9_]{0,39}$/;

export type Range = "6h" | "24h" | "7d" | "30d" | "1y";
export const RANGES: Record<Range, { label: string; hours: number }> = {
  "6h": { label: "6 hours", hours: 6 },
  "24h": { label: "24 hours", hours: 24 },
  "7d": { label: "7 days", hours: 24 * 7 },
  "30d": { label: "30 days", hours: 24 * 30 },
  "1y": { label: "1 year", hours: 24 * 365 },
};
