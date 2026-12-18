-- A station can be shared with one team. The owner keeps the keys and every setting; teammates can look.
alter table stations add column if not exists team_id uuid references teams (id) on delete set null;
create index if not exists stations_team_idx on stations (team_id) where team_id is not null;
