# News: extreme weather and why local measurements matter

`/news` lists recent stories about extreme weather and local measurements, each linking to its publisher, above a short explanation of why
measuring where you live matters (with its sources).

## Where the stories come from

A fixed list of publishers' own RSS/Atom feeds in `src/lib/news/sources.ts` (NASA Earth Observatory, NOAA, Eos, Carbon Brief, Yale Climate
Connections, Inside Climate News, Phys.org, ScienceDaily). Nothing is fetched from an address anyone typed. To add or drop a source, edit that
list. A page on the site shows each source and when it was last reached.

* **What is kept:** the headline, a short excerpt (at most 280 characters, as the feed offers it), the date and the link. Never the article.
* **What counts:** a story is kept when its headline or excerpt matches the keyword rules in `sources.ts` (heat, floods, storms, drought,
  wildfire, cold, local measurements). It is a keyword match, so it can include a loosely related story and miss a relevant one; the page says so.
* **When:** the first visit after six hours without a refresh starts one in the background (the visitor never waits). An administrator can
  also call `newsRefreshNow`. Items older than 120 days are deleted.
* **Safety:** only https feeds from the fixed list, 20 s timeout, 3 MB cap, links must be http(s), text is stripped of tags.

The pod must be allowed to reach these hosts. If a feed cannot be reached, the page shows "Could not be reached" for that source and keeps
what it has.

## Checking

`npm run smoke:news` fetches the real feeds into an in-memory database. `src/lib/news/feed.test.ts` covers the parser and the topic rules.
