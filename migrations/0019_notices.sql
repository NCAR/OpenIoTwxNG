-- Optional emails, chosen on the account page. Security notices are always sent and ignore these.
--   notify_team    "someone joined your team", "a station was shared with your team"   (on by default)
--   notify_silent  "your station stopped reporting", "your station is back"            (on by default)
--   notify_signin  "new sign-in from a device we have not seen"                        (off by default)
alter table profiles add column if not exists notify_team   boolean not null default true;
alter table profiles add column if not exists notify_silent boolean not null default true;
alter table profiles add column if not exists notify_signin boolean not null default false;

-- Set while a station is known to be silent and its owner has been told, so one outage is one email.
alter table stations add column if not exists silent_notified_at timestamptz;
-- Stations that are already silent when this ships are marked, so nobody gets a burst of emails about old news.
update stations set silent_notified_at = now()
  where source = 'device' and last_seen_at is not null and last_seen_at < now() - interval '6 hours' and silent_notified_at is null;

-- Browsers/devices a person has signed in from (kind of browser + system only, never a cookie or a fingerprint).
create table if not exists known_devices (
  user_id    text not null,
  device     text not null,
  first_seen timestamptz not null default now(),
  last_seen  timestamptz not null default now(),
  primary key (user_id, device)
);
