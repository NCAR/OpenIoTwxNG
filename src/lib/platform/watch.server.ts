/**
 * Watches for stations that stopped reporting, and for the ones that came back, and tells their owners (once per outage).
 * Server-only. Started from the health check, which the cluster calls all the time, so it is running within seconds of a
 * pod starting. Several app copies can run it: a station is claimed with one UPDATE, so only one copy sends each email.
 *
 *   STATION_SILENT_HOURS  how long without a reading counts as silent (default 6)
 *   STATION_WATCH=off     turn the watcher off
 *
 * Only stations that report on their own (source "device") and are active. A station last heard of more than a week ago is
 * treated as retired, not as news.
 */
import { getSql } from "@/lib/db";
import { notifyUser } from "@/lib/notify.server";

const g = globalThis as typeof globalThis & { __stationWatch__?: ReturnType<typeof setInterval> };
const TICK_MS = 5 * 60_000;

export const silentHours = (): number => {
  const n = Number(process.env.STATION_SILENT_HOURS);
  return Number.isFinite(n) && n >= 1 && n <= 168 ? n : 6;
};

/** One pass. Exported so tests can run it. Returns what it did. */
export async function watchOnce(): Promise<{ silent: number; back: number }> {
  const sql = await getSql();
  const hours = silentHours();
  const gone = await sql<{ name: string; owner_id: string; last_seen_at: string }>`
    update stations set silent_notified_at = now()
    where id in (
      select id from stations
      where source = 'device' and status = 'active' and silent_notified_at is null
        and last_seen_at < now() - ${hours}::int * interval '1 hour'
        and last_seen_at > now() - interval '7 days'
      limit 50)
    returning name, owner_id, last_seen_at`;
  for (const s of gone) {
    await notifyUser(s.owner_id, { kind: "station_silent", station: s.name, hours, lastSeen: new Date(s.last_seen_at).toUTCString() });
  }
  const back = await sql<{ name: string; owner_id: string }>`
    update stations set silent_notified_at = null
    where id in (
      select id from stations where source = 'device' and silent_notified_at is not null and last_seen_at > silent_notified_at limit 50)
    returning name, owner_id`;
  for (const s of back) await notifyUser(s.owner_id, { kind: "station_back", station: s.name });
  return { silent: gone.length, back: back.length };
}

export function startStationWatch(): void {
  if (g.__stationWatch__ || process.env.STATION_WATCH === "off") return;
  g.__stationWatch__ = setInterval(() => {
    watchOnce().catch((e) => console.error("[station-watch]", e instanceof Error ? e.message : e));
  }, TICK_MS);
  g.__stationWatch__.unref?.();
}
