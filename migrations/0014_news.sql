-- News about extreme weather and why local measurements matter. Only what a publisher's own feed offers for syndication is kept: the
-- headline, a short excerpt, the date and the link back to the original. The full article always stays with its publisher.
create table if not exists news_items (
  id           uuid primary key default gen_random_uuid(),
  source       text not null,
  url          text not null unique,
  title        text not null,
  summary      text not null default '',
  published_at timestamptz not null,
  topics       text[] not null default '{}',
  fetched_at   timestamptz not null default now()
);
create index if not exists news_items_published_idx on news_items (published_at desc);

-- How the last fetch of each source went, so a feed that stops working is visible instead of silently empty.
create table if not exists news_sources (
  source      text primary key,
  checked_at  timestamptz not null default now(),
  ok          boolean not null,
  items       int not null default 0,
  error       text not null default ''
);
