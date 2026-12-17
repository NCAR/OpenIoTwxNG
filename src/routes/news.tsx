import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";
import { Notice, btnGhost, btnPrimary } from "@/components/platform-ui";
import { ago, useAsync } from "@/lib/platform/hooks";
import { newsList, newsSources } from "@/lib/news/news-api";
import { TOPICS, type Topic } from "@/lib/news/sources";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/news")({
  head: () => ({
    meta: [
      { title: "News: extreme weather and local measurements | OpenIoTwx" },
      { name: "description", content: "Recent reporting on extreme weather, and why measuring it where you live matters, with the source of every story." },
    ],
  }),
  component: News,
});

const PAGE = 24;

function News() {
  const [topic, setTopic] = useState<Topic | null>(null);
  const [more, setMore] = useState(0);
  const list = useAsync(() => newsList({ data: { topic, limit: PAGE * (more + 1), offset: 0 } }), [topic, more]);
  const sources = useAsync(() => newsSources(), []);
  const items = list.data?.items ?? [];

  return (
    <main id="content" className="mx-auto max-w-5xl px-4 py-8">
      <h1 className="font-display text-4xl sm:text-5xl">Extreme weather, and why local measurements matter</h1>
      <p className="mt-3 max-w-2xl text-muted">
        Recent reporting from science agencies and newsrooms, with the source of every story. We show the headline and a short excerpt; the story itself stays
        with the publisher, one click away.
      </p>

      <section className="mt-8 rounded-2xl border border-line bg-card p-5" aria-labelledby="why-local">
        <h2 id="why-local" className="font-display text-2xl">
          Why measure it where you live
        </h2>
        <div className="mt-3 grid max-w-3xl gap-3 text-sm leading-relaxed">
          <p>
            <strong>One number for a whole area hides the difference between blocks.</strong> Satellites and weather models describe large areas: a model gives one value
            for a whole grid square, often many kilometres across, and the official station may be at an airport on the other side of town. Your street can be
            in a different situation: shade or pavement, a breeze or none, a low spot where cold air collects.
          </p>
          <p>
            <strong>The differences can be large.</strong> The US Environmental Protection Agency reports that, in the United States, the urban heat island effect makes
            daytime temperatures in cities about 1–7°F higher than in the surrounding areas, and nighttime temperatures about 2–5°F higher. Within a city, the
            EPA notes, some areas are hotter than others because of the uneven spread of buildings, pavement and trees.
          </p>
          <p>
            <strong>What people feel is more than air temperature.</strong> Heat on a body also depends on humidity, wind and the sun's radiation from the ground and walls. That
            is why an OpenIoTwx station can measure wind and a mean radiant temperature next to the air temperature, at the place where people actually stand.
          </p>
          <p>
            <strong>Remote and local measurements work together.</strong> Satellites and models cover everywhere, at once. A local station tells you what happened at one place,
            all the time, and its record can show how far a regional forecast was from what you actually lived through.
          </p>
        </div>
        <p className="mt-4 text-xs text-muted">
          Sources:{" "}
          <a className="underline" href="https://www.epa.gov/heatislands/learn-about-heat-islands" target="_blank" rel="noopener noreferrer">
            US EPA, Learn About Heat Islands
          </a>
          {" · "}
          <a className="underline" href="https://www.weather.gov/safety/heat-index" target="_blank" rel="noopener noreferrer">
            National Weather Service, Heat Index
          </a>
          . The other paragraphs are general explanations, not figures.
        </p>
        <div className="mt-4 flex flex-wrap gap-2">
          <Link to="/wizard" className={btnPrimary}>
            Plan a station for your place
          </Link>
          <Link to="/map" className={btnGhost}>
            See the network
          </Link>
        </div>
      </section>

      <section className="mt-10" aria-labelledby="stories">
        <h2 id="stories" className="font-display text-2xl">
          Recent stories
        </h2>
        <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label="Filter by topic">
          {[{ id: null, label: "All" }, ...TOPICS].map((t) => (
            <button
              key={t.id ?? "all"}
              type="button"
              aria-pressed={topic === t.id}
              onClick={() => {
                setTopic(t.id as Topic | null);
                setMore(0);
              }}
              className={cn("min-h-10 rounded-full border px-4 text-sm transition-colors", topic === t.id ? "border-kelp bg-kelp text-paper" : "border-line bg-card hover:border-kelp")}
            >
              {t.label}
            </button>
          ))}
        </div>
        {list.error ? <div className="mt-4"><Notice>{list.error}</Notice></div> : null}
        {list.loading && !list.data ? <p className="mt-4 text-muted">Loading stories…</p> : null}
        <ul className="mt-4 grid gap-3">
          {items.map((n) => (
            <li key={n.id} className="rounded-2xl border border-line bg-card p-4">
              <p className="text-xs text-muted">
                {n.sourceName} · {ago(n.publishedAt)}
                {n.topics.length ? ` · ${n.topics.map((t) => TOPICS.find((x) => x.id === t)?.label ?? t).join(", ")}` : ""}
              </p>
              <h3 className="mt-1 font-display text-lg leading-snug">
                <a href={n.url} target="_blank" rel="noopener noreferrer" className="underline decoration-line underline-offset-4 hover:decoration-kelp">
                  {n.title}
                </a>
              </h3>
              {n.summary ? <p className="mt-1 text-sm text-muted">{n.summary}</p> : null}
              <a href={n.url} target="_blank" rel="noopener noreferrer" className="mt-2 inline-block text-sm text-kelp-deep underline">
                Read it at {n.sourceName}
              </a>
            </li>
          ))}
        </ul>
        {list.data && !items.length ? (
          <p className="mt-4 rounded-2xl border border-line bg-card p-4 text-sm text-muted">
            {list.data.refreshing || !list.data.checkedAt
              ? "The first stories are being gathered now. Check back in a minute."
              : "No stories on this topic right now."}
          </p>
        ) : null}
        {items.length >= PAGE * (more + 1) ? (
          <button type="button" className={`${btnGhost} mt-4`} onClick={() => setMore(more + 1)}>
            Show more
          </button>
        ) : null}
        {list.data?.checkedAt ? <p className="mt-3 text-xs text-muted">Last checked {ago(list.data.checkedAt)}. The list refreshes about every six hours.</p> : null}
      </section>

      <section className="mt-10" aria-labelledby="how">
        <h2 id="how" className="font-display text-2xl">
          Where this list comes from
        </h2>
        <p className="mt-2 max-w-3xl text-sm text-muted">
          The site reads the public news feeds of the publishers below, which they offer for this purpose. A story is kept only if its headline or excerpt mentions extreme
          weather (heat, floods, storms, drought, wildfire, cold) or local measurements (microclimate, heat islands, weather stations, community sensors). That is a
          keyword match, so it can include a story that is only loosely about the topic and miss one that is. Nothing is rewritten, and we do not vouch for any
          story: judge each by its source.
        </p>
        <ul className="mt-3 grid gap-2 sm:grid-cols-2">
          {sources.data?.map((s) => (
            <li key={s.id} className="rounded-2xl border border-line bg-card p-3 text-sm">
              <a href={s.home} target="_blank" rel="noopener noreferrer" className="font-medium underline">
                {s.name}
              </a>
              <p className="mt-0.5 text-xs text-muted">{s.why}</p>
              <p className="mt-1 text-xs text-muted">
                {s.checkedAt ? (s.ok ? `Checked ${ago(s.checkedAt)}` : `Could not be reached ${ago(s.checkedAt)}`) : "Not checked yet"}
              </p>
            </li>
          ))}
        </ul>
      </section>
    </main>
  );
}
