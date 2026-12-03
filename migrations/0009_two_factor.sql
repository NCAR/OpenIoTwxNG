-- Two-step sign-in (an authenticator app, plus one-time backup codes).
--
-- These are the tables Better Auth's two-factor plugin reads and writes. The columns are camelCase and MUST stay
-- double-quoted, like the rest of the Better Auth schema (0001_auth.sql). The secret and the backup codes are stored
-- encrypted with BETTER_AUTH_SECRET, so changing that secret makes every enrolled authenticator unusable (people would
-- need a reset: docs/TWO-FACTOR.md).

alter table "user" add column if not exists "twoFactorEnabled" boolean default false;

create table if not exists "twoFactor" (
  "id" text not null primary key,
  "secret" text not null,
  "backupCodes" text not null,
  "userId" text not null references "user" ("id") on delete cascade,
  "verified" boolean default true,
  "failedVerificationCount" integer default 0,
  "lockedUntil" timestamptz
);

create index if not exists "twoFactor_secret_idx" on "twoFactor" ("secret");
create index if not exists "twoFactor_userId_idx" on "twoFactor" ("userId");
