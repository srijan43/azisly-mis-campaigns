-- Direct Email database (SQLite). Kept close to standard SQL so it can move to PostgreSQL/Supabase:
-- times are ISO 8601 UTC text, true/false is 0/1, and lists are JSON text.
-- This is separate from the official Azisly MIS database, which this project never touches.

create table if not exists users (
  id          text primary key,
  email       text not null unique check (email = lower(email)),
  password    text not null,                         -- scrypt hash, never the password
  is_admin    integer not null default 0 check (is_admin in (0, 1)),
  created_at  text not null
);
create table if not exists sessions (
  token_hash  text primary key,                      -- SHA-256 of the cookie value
  user_id     text not null references users (id) on delete cascade,
  expires_at  text not null
);

-- The copy of a campaign given to Direct Email. A new submission replaces it, raises version and clears the approval.
create table if not exists campaigns (
  id             text primary key,
  version        integer not null default 1,
  state          text not null check (state in ('Active', 'Released')),
  type           text not null check (type in ('Production', 'Test')),
  name           text not null,
  subject        text not null,
  body_html      text not null,
  fallbacks      text not null,
  recipients     text not null,
  content_hash   text not null,
  approval_hash  text,
  approved_by    text references users (id),
  approved_at    text,
  approved_count integer,
  submitted_by   text not null references users (id),
  submitted_at   text not null
);

-- Consent history: rows are only added. The latest row for a Mail ID counts.
create table if not exists consents (
  id           integer primary key autoincrement,
  email        text not null check (email = lower(email)),
  status       text not null check (status in ('Granted', 'Withdrawn')),
  source       text not null,
  source_name  text not null default '',
  evidence     text not null default '',
  obtained_at  text not null,
  recorded_by  text not null references users (id),
  recorded_at  text not null
);
create index if not exists consents_email_idx on consents (email, id);

-- simulated = 1: an unsubscribe made up by the fake sender. It only affects simulated runs.
create table if not exists suppressions (
  email      text not null check (email = lower(email)),
  simulated  integer not null default 0 check (simulated in (0, 1)),
  reason     text not null default '',
  created_at text not null,
  primary key (email, simulated)
);

create table if not exists runs (
  id             text primary key,
  request_id     text not null unique,               -- a repeated click or retry can't start a second run
  campaign_id    text not null references campaigns (id),
  version        integer not null,
  kind           text not null check (kind in ('test', 'campaign')),
  provider       text not null,
  simulated      integer not null check (simulated in (0, 1)),
  scenario       text not null default '',
  status         text not null check (status in ('Sending', 'Stopped', 'Completed')),
  content_hash   text not null,
  subject        text not null,
  body_html      text not null,
  fallbacks      text not null,
  excluded       text not null,
  started_by     text not null references users (id),
  started_at     text not null,
  finished_at    text
);
-- One real campaign run ever. A simulation can be repeated only after withdrawing and submitting again.
create unique index if not exists runs_one_real on runs (campaign_id) where kind = 'campaign' and simulated = 0;
create unique index if not exists runs_one_simulated on runs (campaign_id, version) where kind = 'campaign' and simulated = 1;

create table if not exists messages (
  id           text primary key,
  run_id       text not null references runs (id),
  campaign_id  text not null references campaigns (id),
  kind         text not null check (kind in ('test', 'campaign')),
  simulated    integer not null check (simulated in (0, 1)),
  content_hash text not null,
  seq          integer not null,
  email        text not null check (email = lower(email)),
  recipient    text not null,
  status       text not null default 'Pending' check (status in
                 ('Pending', 'Sending', 'Accepted', 'Failed', 'Unknown', 'Bounced', 'Replied', 'Unsubscribed')),
  attempts     integer not null default 0,
  claim        text,                                 -- which worker is sending it, and since when
  claimed_at   text,
  not_before   text not null default '',
  provider_id  text,
  detail       text not null default '',
  updated_at   text not null,
  unique (run_id, email)
);
create unique index if not exists messages_one_real on messages (campaign_id, email) where kind = 'campaign' and simulated = 0;
create index if not exists messages_status_idx on messages (status, run_id, seq);
create index if not exists messages_content_idx on messages (content_hash, email);

-- Every status change. Rows are only added.
create table if not exists events (
  id           integer primary key autoincrement,
  message_id   text not null references messages (id),
  event_key    text unique,                          -- the provider's id for an event, so it is counted once
  from_status  text not null,
  to_status    text not null,
  source       text not null check (source in ('worker', 'provider')),
  simulated    integer not null check (simulated in (0, 1)),
  detail       text not null default '',
  created_at   text not null
);
create index if not exists events_message_idx on events (message_id, id);

-- Who did what. Rows are only added.
create table if not exists audit (
  id           integer primary key autoincrement,
  user_id      text not null references users (id),
  action       text not null,
  campaign_id  text,
  detail       text not null default '',
  created_at   text not null
);

create trigger if not exists events_no_update   before update on events   begin select raise(abort, 'events are append-only'); end;
create trigger if not exists events_no_delete   before delete on events   begin select raise(abort, 'events are append-only'); end;
create trigger if not exists consents_no_update before update on consents begin select raise(abort, 'consents are append-only'); end;
create trigger if not exists consents_no_delete before delete on consents begin select raise(abort, 'consents are append-only'); end;
create trigger if not exists audit_no_update    before update on audit    begin select raise(abort, 'audit is append-only'); end;
create trigger if not exists audit_no_delete    before delete on audit    begin select raise(abort, 'audit is append-only'); end;
