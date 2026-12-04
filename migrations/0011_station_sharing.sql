-- A station's owner can give anyone a view-only link to it, for as long as they want, and turn it off again.
-- share_token is the secret part of the link (/stations/<slug>?share=<token>); share_enabled switches the link on or off. A new link replaces the
-- token, so the old one stops working. Both start off: nothing is shared until the owner chooses to. The token is never part of the station
-- rows that other people can read.
alter table stations add column if not exists share_token text;
alter table stations add column if not exists share_enabled boolean not null default false;
create unique index if not exists stations_share_token_idx on stations (share_token) where share_token is not null;
