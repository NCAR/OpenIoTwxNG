-- Saved plans can be shared with anyone by a short link and a QR code, whether or not they have an account.
-- public_id is the plan's short, unguessable id (12 hex characters) used in /p/<public_id>. share_enabled turns the link on or off:
-- every plan starts private: saving never shares it. The owner turns sharing on (Share plan) and can turn it off again with one click.
alter table plans add column if not exists public_id text;
alter table plans add column if not exists share_enabled boolean not null default false;
update plans set public_id = substr(md5(random()::text || id::text || clock_timestamp()::text), 1, 12) where public_id is null;
create unique index if not exists plans_public_id_idx on plans (public_id);
