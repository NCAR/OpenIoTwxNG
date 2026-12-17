import assert from "node:assert/strict";
import { listNews, newsSourceStatus, refreshNews } from "@/lib/news/news.server";

const res = await refreshNews();
console.log(res.map((r) => `${r.source}:${r.ok ? r.items : "FAIL " + r.error}`).join("  "));
assert.ok(res.some((r) => r.ok), "at least one source worked");
const all = await listNews({ limit: 100, offset: 0 });
assert.ok(all.items.length > 5, "stories stored");
assert.ok(all.items.every((i) => /^https?:\/\//.test(i.url) && i.topics.length > 0));
const heat = await listNews({ topic: "heat", limit: 100, offset: 0 });
assert.ok(heat.items.every((i) => i.topics.includes("heat")));
const again = await refreshNews(); // same items again must not duplicate
assert.equal((await listNews({ limit: 500, offset: 0 })).items.length, all.items.length);
assert.ok((await newsSourceStatus()).every((s) => s.checkedAt));
console.log("news smoke test OK,", all.items.length, "stories;", again.length, "sources");
