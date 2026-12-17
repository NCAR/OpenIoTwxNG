/**
 * Read an RSS 2.0 or Atom feed into plain items. No dependencies and no I/O: the text goes in, items come out (feed.test.ts).
 * Everything is treated as untrusted: tags are stripped from text, only web links are kept, and lengths are capped.
 */
export type FeedItem = { title: string; url: string; summary: string; publishedAt: string };

const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“", ndash: "–", mdash: "—", hellip: "…" };

function decode(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === "#") {
      const code = e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return code > 0 && code < 0x110000 ? String.fromCodePoint(code) : "";
    }
    return NAMED[e.toLowerCase()] ?? m;
  });
}

/** Text from a feed field: CDATA unwrapped, tags removed, entities decoded, spaces collapsed. */
export function plain(raw: string, max: number): string {
  let s = raw.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1");
  s = decode(s); // entities first: many feeds carry escaped HTML (&lt;p&gt;)
  s = s.replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ").replace(/<[^>]*>/g, " ");
  s = decode(s).replace(/\s+/g, " ").trim();
  if (s.length <= max) return s;
  const cut = s.slice(0, max);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(" "), max - 40)).trimEnd()}…`;
}

const field = (block: string, tag: string): string | null => {
  const m = block.match(new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, "i"));
  return m ? m[1] : null;
};

export function safeUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  try {
    const u = new URL(decode(raw.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1").trim()));
    return u.protocol === "https:" || u.protocol === "http:" ? u.href : null;
  } catch {
    return null;
  }
}

/** A date from a feed, as an ISO string. Missing or unreadable dates, and dates in the future, count as "now" so they sort at the top, not beyond. */
export function feedDate(raw: string | null | undefined, now = Date.now()): string {
  const t = raw ? Date.parse(decode(raw.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")).trim()) : NaN;
  return new Date(Number.isFinite(t) && t <= now + 3600_000 ? t : now).toISOString();
}

export function parseFeed(xml: string, now = Date.now()): FeedItem[] {
  const out: FeedItem[] = [];
  const atom = /<feed[\s>]/i.test(xml.slice(0, 2000)) && !/<rss[\s>]/i.test(xml.slice(0, 2000));
  const re = atom ? /<entry[\s>][\s\S]*?<\/entry>/gi : /<item[\s>][\s\S]*?<\/item>/gi;
  for (const block of xml.match(re) ?? []) {
    const title = plain(field(block, "title") ?? "", 200);
    let url: string | null;
    if (atom) {
      const links = [...block.matchAll(/<link\b([^>]*)>/gi)].map((m) => m[1]);
      const alt = links.find((a) => /rel=["']alternate["']/i.test(a)) ?? links.find((a) => !/rel=/i.test(a)) ?? links[0];
      url = safeUrl(alt?.match(/href=["']([^"']+)["']/i)?.[1]);
    } else {
      url = safeUrl(field(block, "link")) ?? safeUrl(block.match(/<guid[^>]*isPermaLink=["']true["'][^>]*>([\s\S]*?)<\/guid>/i)?.[1]);
    }
    if (!title || !url) continue;
    const summary = plain(field(block, atom ? "summary" : "description") ?? field(block, "content") ?? field(block, "content:encoded") ?? "", 280);
    out.push({ title, url, summary, publishedAt: feedDate(field(block, atom ? "published" : "pubDate") ?? field(block, "updated") ?? field(block, "dc:date"), now) });
  }
  return out;
}
