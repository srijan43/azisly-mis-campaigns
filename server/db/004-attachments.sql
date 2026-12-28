-- Version 4: files attached to the submitted copy of a campaign, and people who get the same email again.
create table attachments (
  campaign_id text not null references campaigns (id),
  seq         integer not null,
  name        text not null,
  size        integer not null,
  data        blob not null,
  primary key (campaign_id, seq)
);
alter table runs add column again text not null default '[]';      -- got this content before; the admin approved sending it again
