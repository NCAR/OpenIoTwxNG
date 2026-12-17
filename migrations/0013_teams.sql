-- Teams. Everyone can work alone (a team of one, made the first time they open Teams) or invite people by email.
--
-- A team has leaders (who invite people, set roles and hand out tasks) and members. Each member can also carry skills, such as "print"
-- for the people who have a 3D printer, so the leader can see who to ask. A saved plan can belong to a team: every member can open it,
-- and the plan's task list becomes a shared board where each task has one person and a done mark.
--
-- The plan's own words (its answers) stay in plans.data, unchanged. The board only stores who does what and whether it is done, keyed
-- by the task's id, so it survives the plan being re-saved.
create table if not exists teams (
  id         uuid primary key default gen_random_uuid(),
  name       text not null,
  created_by text not null,
  -- The team made for a person who starts alone. It is theirs; it cannot be deleted while it is their only team.
  personal   boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists team_members (
  team_id   uuid not null references teams (id) on delete cascade,
  user_id   text not null,
  role      text not null default 'member' check (role in ('leader', 'member')),
  -- What this person can do for the team: print, build, install, data. Free for the leader to set; shown next to their name.
  skills    text[] not null default '{}',
  joined_at timestamptz not null default now(),
  primary key (team_id, user_id)
);
create index if not exists team_members_user_idx on team_members (user_id);

-- An invitation is for one email address and one team. The link carries a secret; only its hash is stored. It works once, for 14 days,
-- and only for the account whose confirmed email address is the one invited.
create table if not exists team_invites (
  id          uuid primary key default gen_random_uuid(),
  team_id     uuid not null references teams (id) on delete cascade,
  email       text not null,
  role        text not null default 'member' check (role in ('leader', 'member')),
  skills      text[] not null default '{}',
  -- Opening the link takes them straight to this plan once they have joined.
  plan_id     uuid,
  token_hash  text not null unique,
  invited_by  text not null,
  created_at  timestamptz not null default now(),
  expires_at  timestamptz not null,
  accepted_at timestamptz,
  revoked_at  timestamptz
);
create index if not exists team_invites_team_idx on team_invites (team_id, created_at desc);

alter table plans add column if not exists team_id uuid references teams (id) on delete set null;
create index if not exists plans_team_idx on plans (team_id) where team_id is not null;

-- Who does which task of a plan, and whether it is done.
create table if not exists plan_tasks (
  plan_id     uuid not null references plans (id) on delete cascade,
  task_id     text not null,
  assignee_id text,
  done        boolean not null default false,
  done_by     text,
  done_at     timestamptz,
  updated_at  timestamptz not null default now(),
  primary key (plan_id, task_id)
);
