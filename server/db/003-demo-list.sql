-- Version 3: the demo list, filled from uploaded spreadsheets. DIRECT_DEMO_RECIPIENTS in .env adds to it.
create table demo_list (
  email    text primary key check (email = lower(email)),
  added_by text not null references users (id),
  added_at text not null
);
