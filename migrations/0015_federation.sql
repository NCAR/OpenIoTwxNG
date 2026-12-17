-- Federation. OpenIoTwx hubs are independent sites that can link to each other, and forecast work can be done by independent compute
-- projects (CREDIT on BOINC) that volunteers' computers take part in. This site owns the parts in the middle:
--   * hub_peers: other hubs this one has linked to. Only what a hub already shows publicly (its public stations) is read from it.
--   * compute_projects: forecast projects this hub may send work to. A project authenticates with its own token (only the hash is kept).
--   * forecast_jobs: a request for a regional forecast, its progress, and the validated summary the project sends back.
--   * volunteer_nodes: people who said they lend a computer to a project.
create table if not exists hub_peers (
  id            uuid primary key default gen_random_uuid(),
  url           text not null unique,
  name          text not null default '',
  region        text not null default '',
  status        text not null default 'linked' check (status in ('linked', 'paused')),
  added_by      text not null,
  added_at      timestamptz not null default now(),
  checked_at    timestamptz,
  ok            boolean,
  error         text not null default '',
  station_count int not null default 0,
  stations      jsonb not null default '[]'::jsonb
);

create table if not exists compute_projects (
  id             uuid primary key default gen_random_uuid(),
  name           text not null,
  kind           text not null default 'credit-boinc' check (kind in ('credit-boinc', 'boinc-central')),
  url            text not null,
  region         text not null default '',
  description    text not null default '',
  status         text not null default 'active' check (status in ('active', 'paused')),
  token_hash     text not null unique,
  created_by     text not null,
  created_at     timestamptz not null default now(),
  last_polled_at timestamptz
);

create table if not exists forecast_jobs (
  id           uuid primary key default gen_random_uuid(),
  project_id   uuid not null references compute_projects (id) on delete cascade,
  requested_by text not null,
  region_name  text not null default '',
  bbox         jsonb not null,
  init_time    timestamptz not null,
  lead_hours   int not null check (lead_hours between 6 and 384),
  members      int not null default 1 check (members between 1 and 50),
  status       text not null default 'queued' check (status in ('queued', 'claimed', 'running', 'validating', 'done', 'failed', 'cancelled')),
  progress     int not null default 0 check (progress between 0 and 100),
  summary      jsonb,
  result_url   text,
  error        text not null default '',
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  claimed_at   timestamptz
);
create index if not exists forecast_jobs_queue_idx on forecast_jobs (project_id, status, created_at);
create index if not exists forecast_jobs_user_idx on forecast_jobs (requested_by, created_at desc);

create table if not exists volunteer_nodes (
  id         uuid primary key default gen_random_uuid(),
  user_id    text not null,
  project_id uuid not null references compute_projects (id) on delete cascade,
  label      text not null default '',
  joined_at  timestamptz not null default now(),
  unique (user_id, project_id, label)
);
