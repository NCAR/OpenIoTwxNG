import assert from "node:assert/strict";
import { test } from "node:test";
import { feedDate, parseFeed, plain, safeUrl } from "./feed.ts";
import { classify } from "./sources.ts";

const NOW = Date.parse("2026-06-01T12:00:00Z");

const RSS = `<?xml version="1.0"?><rss version="2.0"><channel><title>T</title>
<item><title><![CDATA[Heat wave grips the &amp; city]]></title><link>https://example.org/a?x=1&amp;y=2</link>
<description>&lt;p&gt;Temperatures hit &lt;b&gt;45&lt;/b&gt; degrees &amp;amp; more.&lt;/p&gt;</description><pubDate>Mon, 01 Jun 2026 08:00:00 GMT</pubDate></item>
<item><title>No link here</title><description>x</description></item>
<item><title>Bad scheme</title><link>javascript:alert(1)</link></item>
<item><title>Future</title><link>https://example.org/f</link><pubDate>Mon, 01 Jun 2037 08:00:00 GMT</pubDate></item>
</channel></rss>`;

const ATOM = `<feed xmlns="http://www.w3.org/2005/Atom"><entry><title>Flash flood warning</title>
<link rel="self" href="https://example.org/self"/><link rel="alternate" href="https://example.org/flood"/>
<summary type="html">&lt;script&gt;x()&lt;/script&gt;Rivers rise.</summary><updated>2026-05-31T10:00:00Z</updated></entry></feed>`;

test("RSS: CDATA, entities and escaped HTML are cleaned; bad items are skipped", () => {
  const items = parseFeed(RSS, NOW);
  assert.equal(items.length, 2);
  assert.equal(items[0].title, "Heat wave grips the & city");
  assert.equal(items[0].url, "https://example.org/a?x=1&y=2");
  assert.equal(items[0].summary, "Temperatures hit 45 degrees & more.");
  assert.equal(items[0].publishedAt, "2026-06-01T08:00:00.000Z");
});

test("a date in the future is not trusted", () => {
  const f = parseFeed(RSS, NOW)[1];
  assert.equal(f.title, "Future");
  assert.equal(f.publishedAt, new Date(NOW).toISOString());
  assert.equal(feedDate("garbage", NOW), new Date(NOW).toISOString());
});

test("Atom: the alternate link is used and scripts are dropped", () => {
  const [e] = parseFeed(ATOM, NOW);
  assert.equal(e.url, "https://example.org/flood");
  assert.ok(!/script|x\(\)/.test(e.summary));
  assert.equal(e.summary, "Rivers rise.");
});

test("only web links; long text is cut at a word", () => {
  assert.equal(safeUrl("ftp://x.org/a"), null);
  assert.equal(safeUrl("data:text/html,hi"), null);
  const s = plain("word ".repeat(200), 100);
  assert.ok(s.length <= 101 && s.endsWith("…"));
});

test("classify: extreme weather and local-measurement stories are kept, others are not", () => {
  assert.deepEqual(classify("Heat wave grips Phoenix", ""), ["heat"]);
  assert.ok(classify("City maps the urban heat island block by block", "").includes("local"));
  assert.ok(classify("Hurricane season outlook", "flooding expected").includes("storm"));
  assert.deepEqual(classify("New smartphone released", "faster chip"), []);
  assert.deepEqual(classify("Heating bills fall", "gas prices"), []);
});
