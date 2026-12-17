/** News data access (server-only): fetch the fixed list of feeds, keep the relevant items, serve them. */
import { getSql } from "@/lib/db";
import { parseFeed } from "./feed";
import { SOURCES, TOPICS, classify, sourceName, type Topic } from "./sources";

const MAX_BYTES = 3_000_000;
const PER_SOURCE = 60;
const KEEP_DAYS = 120;
const STALE_MS = 6 * 3600_000;
const UA = "OpenIoTwx-News/1.0 (headlines and short excerpts only; each item links to its publisher)";

export type NewsRow = { id: string; source: string; sourceName: string; url: string; title: string; summary: string; publishedAt: string; topics: Topic[] };

async function fetchText(url: string): Promise<string> {
  const res = await fetch(url, { headers: { "user-agent": UA, accept: "application/rss+xml, application/atom+xml, application/xml, text/xml;q=0.9, */*;q=0.5" }, signal: AbortSignal.timeout(20_000), redirect: "follow" });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  if (!res.url.startsWith("https://")) throw new Error("redirected away from https");
  const reader = res.body?.getReader();
  if (!reader) throw new Error("no body");
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > MAX_BYTES) {
      await reader.cancel();
      throw new Error("feed too large");
    }
    chunks.push(value);
  }
  return new TextDecoder("utf-8").decode(Buffer.concat(chunks));
}

let running: Promise<{ source: string; ok: boolean; items: number; error: string }[]> | null = null;

/** Fetch every source once and store what is about extreme weather or local measurements. One source failing never stops the others. */
export function refreshNews() {
  running ??= (async () => {
    const sql = await getSql();
    const results: { source: string; ok: boolean; items: number; error: string }[] = [];
    await Promise.all(
      SOURCES.map(async (s) => {
        try {
          const items = parseFeed(await fetchText(s.feed))
            .map((i) => ({ ...i, topics: classify(i.title, i.summary) }))
            .filter((i) => i.topics.length > 0)
            .slice(0, PER_SOURCE);
          for (const i of items) {
            await sql`
              insert into news_items (source, url, title, summary, published_at, topics)
              values (${s.id}, ${i.url}, ${i.title}, ${i.summary}, ${i.publishedAt}, ${i.topics})
              on conflict (url) do update set title = excluded.title, summary = excluded.summary, topics = excluded.topics, fetched_at = now()`;
          }
          results.push({ source: s.id, ok: true, items: items.length, error: "" });
        } catch (e) {
          results.push({ source: s.id, ok: false, items: 0, error: (e instanceof Error ? e.message : "failed").slice(0, 200) });
        }
      }),
    );
    for (const r of results) {
      await sql`
        insert into news_sources (source, checked_at, ok, items, error) values (${r.source}, now(), ${r.ok}, ${r.items}, ${r.error})
        on conflict (source) do update set checked_at = now(), ok = excluded.ok, items = excluded.items, error = excluded.error`;
    }
    await sql`delete from news_items where published_at < now() - ${KEEP_DAYS}::int * interval '1 day'`;
    return results;
  })().finally(() => {
    running = null;
  });
  return running;
}

/** The news, newest first. When nothing has been fetched for 6 hours, a refresh starts in the background; this call never waits for it. */
export async function listNews(input: { topic?: Topic | null; limit: number; offset: number }) {
  const sql = await getSql();
  const last = await sql<{ at: string | null }>`select max(checked_at) as at from news_sources`;
  const at = last[0]?.at ? new Date(last[0].at).getTime() : 0;
  if (Date.now() - at > STALE_MS) void refreshNews().catch(() => undefined);
  const topic = input.topic && TOPICS.some((t) => t.id === input.topic) ? input.topic : null;
  const rows = await sql<{ id: string; source: string; url: string; title: string; summary: string; published_at: string; topics: Topic[] }>`
    select id, source, url, title, summary, published_at, topics from news_items
    where (${topic}::text is null or ${topic}::text = any(topics))
    order by published_at desc limit ${input.limit} offset ${input.offset}`;
  const items: NewsRow[] = rows.map((r) => ({ id: r.id, source: r.source, sourceName: sourceName(r.source), url: r.url, title: r.title, summary: r.summary, publishedAt: r.published_at, topics: r.topics ?? [] }));
  return { items, checkedAt: last[0]?.at ?? null, refreshing: running !== null };
}

export async function newsSourceStatus() {
  const sql = await getSql();
  const rows = await sql<{ source: string; checked_at: string; ok: boolean; items: number; error: string }>`select source, checked_at, ok, items, error from news_sources order by source`;
  return SOURCES.map((s) => {
    const r = rows.find((x) => x.source === s.id);
    return { id: s.id, name: s.name, home: s.home, why: s.why, checkedAt: r?.checked_at ?? null, ok: r?.ok ?? null, items: r?.items ?? 0, error: r?.error ?? "" };
  });
}
