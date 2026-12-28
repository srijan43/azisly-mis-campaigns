-- Version 2: Gmail. Applied once, on top of schema.sql.

alter table runs add column account text not null default '';       -- the mailbox a run was started for; '' for the fake sender
alter table messages add column thread_id text;                     -- Gmail thread, to recognise replies and bounces
alter table messages add column accepted_at text;
update messages set accepted_at = (select min(created_at) from events where message_id = messages.id and to_status = 'Accepted');

-- The one connected mailbox. refresh_token is encrypted (server/google/crypto.js); the key is not in this database.
create table mailbox (
  id            integer primary key check (id = 1),
  email         text not null check (email = lower(email)),
  refresh_token text not null,
  state         text not null check (state in ('Connected', 'Reconnect')),
  error         text not null default '',
  connected_by  text not null references users (id),
  connected_at  text not null,
  verified_at   text,                                -- an admin saw the real test emails arrive
  verified_by   text references users (id),
  news_cursor   text not null default ''             -- replies and bounces were read up to here
);

-- The consent forms of Phase 1 are gone. A withdrawal stays in force as an opt-out; the old rows stay as history.
insert into suppressions (email, simulated, reason, created_at)
  select c.email, 0, 'Consent withdrawn', c.recorded_at from consents c
  where c.status = 'Withdrawn' and c.id = (select max(id) from consents where email = c.email)
  on conflict do nothing;
