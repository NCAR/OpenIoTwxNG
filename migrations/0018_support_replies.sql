-- Answers an admin sent to a support message from the admin console. The text is kept so the thread can be read later;
-- attachments are only listed (name and size), never stored: they went by email and that is where they live.
create table if not exists support_replies (
  id          uuid primary key default gen_random_uuid(),
  message_id  uuid not null references support_messages (id) on delete cascade,
  created_at  timestamptz not null default now(),
  sent_by     text not null,
  body        text not null,
  files       jsonb not null default '[]'::jsonb
);
create index if not exists support_replies_message_idx on support_replies (message_id, created_at);
