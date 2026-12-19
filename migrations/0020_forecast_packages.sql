-- A finished forecast, packaged for the research data archive (GDEX). The manifest is what the archive reads; the forecast file itself
-- stays where the compute project published it (the manifest carries its address and checksum).
create table if not exists forecast_packages (
  job_id     uuid primary key references forecast_jobs (id) on delete cascade,
  manifest   jsonb not null,
  status     text not null default 'ready' check (status in ('ready', 'submitted')),
  created_by text not null,
  created_at timestamptz not null default now(),
  submitted_at timestamptz
);
