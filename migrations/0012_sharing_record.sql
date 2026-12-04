-- A record of what each station's owner agreed to share, with whom, and when: the NCAR research network and GDEX.
-- Every change is a row that is never edited or removed: joining (grant), leaving (revoke), and changing which variables are shared
-- (scope). Each row says which variables were shared and which were withheld at that moment.
--
-- ncar_withheld and gdex_withheld hold the variables the owner does NOT want to share with that program. Public data files, the network map,
-- and GDEX releases leave those out. What is withheld from NCAR is also withheld from GDEX, which only takes data that is shared with NCAR.
alter table stations add column if not exists ncar_withheld text[] not null default '{}';
alter table stations add column if not exists gdex_withheld text[] not null default '{}';

create table if not exists data_sharing_log (
  id                 bigserial primary key,
  station_id         uuid not null,
  program            text not null check (program in ('ncar', 'gdex')),
  action             text not null check (action in ('grant', 'revoke', 'scope')),
  shared_variables   text[] not null default '{}',
  withheld_variables text[] not null default '{}',
  steward            text not null default '',
  license            text not null default '',
  actor_id           text,
  at                 timestamptz not null default now()
);
create index if not exists data_sharing_log_station_idx on data_sharing_log (station_id, at desc);

-- What was already agreed before this record existed: stations in the network (from when they joined) and GDEX consents (from their own log).
insert into data_sharing_log (station_id, program, action, shared_variables, actor_id, at)
select s.id, 'ncar', 'grant',
       array(select distinct x from unnest(coalesce(s.expected_metrics, '{}') || array(select jsonb_object_keys(coalesce(s.last_values, '{}'::jsonb)))) as x),
       s.owner_id, coalesce(s.ncar_joined_at, s.created_at)
from stations s where s.ncar_network;

insert into data_sharing_log (station_id, program, action, steward, license, actor_id, at)
select l.station_id, 'gdex', l.action, l.steward, l.license, l.actor_id, l.at from gdex_consent_log l;
