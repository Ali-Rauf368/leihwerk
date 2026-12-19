create extension if not exists btree_gist;

create table if not exists orgs (
  id uuid primary key default gen_random_uuid(),
  name text not null, city text not null, lat double precision not null, lng double precision not null,
  plan text not null default 'free' check (plan in ('free','pro','fleet')),
  next_plan text check (next_plan in ('free','pro','fleet')),
  period_end date,
  created_at timestamptz not null default now()
);
create table if not exists users (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references orgs on delete cascade,
  email text not null unique, name text not null, password_hash text not null,
  is_admin boolean not null default false,
  created_at timestamptz not null default now()
);
create table if not exists sessions (
  token_hash text primary key, user_id uuid not null references users on delete cascade, expires_at timestamptz not null
);
create table if not exists assets (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references orgs on delete cascade,
  title text not null, category text not null, description text not null default '',
  day_rate int not null check (day_rate between 100 and 10000000),
  deposit int not null check (deposit >= 0),
  instant boolean not null default false, active boolean not null default true,
  created_at timestamptz not null default now()
);
create index if not exists assets_org on assets(org_id);
create index if not exists assets_cat on assets(category) where active;

create table if not exists bookings (
  id uuid primary key default gen_random_uuid(),
  asset_id uuid not null references assets,
  owner_org uuid not null references orgs, renter_org uuid not null references orgs,
  created_by uuid references users,
  start_day date not null, end_day date not null,
  during daterange generated always as (daterange(start_day, end_day, '[]')) stored,
  status text not null check (status in ('requested','confirmed','active','returned','claimed','completed','declined','expired','cancelled')),
  quote jsonb not null, protection boolean not null, note text not null default '',
  request_key text,
  card_ref text not null,
  claim_amount int, claim_reason text, claim_status text check (claim_status in ('open','contested','settled')), claim_settled int,
  created_at timestamptz not null, returned_at timestamptz, closed_at timestamptz,
  check (owner_org <> renter_org), check (end_day >= start_day),
  unique (renter_org, request_key),
  -- The database itself refuses overlapping rentals, so two simultaneous requests cannot both win.
  constraint no_double_booking exclude using gist (asset_id with =, during with &&)
    where (status in ('requested','confirmed','active','returned','claimed','completed'))
);
create index if not exists bookings_owner on bookings(owner_org, created_at desc);
create index if not exists bookings_renter on bookings(renter_org, created_at desc);
create index if not exists bookings_open on bookings(status) where status in ('requested','returned');

create table if not exists booking_events (
  id bigint generated always as identity primary key,
  booking_id uuid not null references bookings on delete cascade,
  at timestamptz not null, actor text not null, kind text not null, detail text not null default ''
);
create index if not exists booking_events_b on booking_events(booking_id, id);

create table if not exists reviews (
  booking_id uuid primary key references bookings on delete cascade, asset_id uuid not null references assets,
  stars int not null check (stars between 1 and 5), comment text not null default '', at timestamptz not null
);

-- Double-entry ledger. Debits are positive, credits negative, every journal sums to zero.
create table if not exists journals (
  id bigint generated always as identity primary key,
  key text not null unique, kind text not null, booking_id uuid references bookings, org_id uuid references orgs, at timestamptz not null
);
create index if not exists journals_at on journals(at);
create table if not exists entries (
  id bigint generated always as identity primary key,
  journal_id bigint not null references journals, account text not null, org_id uuid references orgs, amount bigint not null check (amount <> 0)
);
create index if not exists entries_journal on entries(journal_id);
create index if not exists entries_account on entries(account, org_id);

create or replace function assert_balanced() returns trigger language plpgsql as $$
begin
  if (select sum(amount) from entries where journal_id = new.journal_id) <> 0 then
    raise exception 'journal % does not balance', new.journal_id;
  end if;
  return null;
end $$;
drop trigger if exists entries_balanced on entries;
create constraint trigger entries_balanced after insert on entries deferrable initially deferred for each row execute function assert_balanced();

create or replace function ledger_is_append_only() returns trigger language plpgsql as $$
begin raise exception 'the ledger is append-only: post a correcting journal instead'; end $$;
drop trigger if exists entries_frozen on entries;
create trigger entries_frozen before update or delete on entries for each row execute function ledger_is_append_only();
drop trigger if exists journals_frozen on journals;
create trigger journals_frozen before update or delete on journals for each row execute function ledger_is_append_only();

-- Photos: either shown on a listing, or evidence for a rental. Evidence can be added but never changed or removed.
create table if not exists photos (
  id uuid primary key default gen_random_uuid(),
  asset_id uuid references assets on delete cascade, booking_id uuid references bookings,
  stage text not null check (stage in ('listing','handover','return')),
  org_id uuid not null references orgs, mime text not null, bytes bytea not null, at timestamptz not null default now(),
  check ((stage = 'listing') = (asset_id is not null)), check ((stage <> 'listing') = (booking_id is not null))
);
create index if not exists photos_asset on photos(asset_id, at) where asset_id is not null;
create index if not exists photos_booking on photos(booking_id, at) where booking_id is not null;

create table if not exists ai_calls (
  id bigint generated always as identity primary key,
  org_id uuid not null references orgs on delete cascade, user_id uuid references users on delete set null,
  feature text not null, status text not null default 'running' check (status in ('running','ok','failed')), metered boolean not null,
  model text, input int not null default 0, output int not null default 0, cache_read int not null default 0, cache_write int not null default 0,
  cost_microusd bigint not null default 0, at timestamptz not null default now()
);
create index if not exists ai_calls_org on ai_calls(org_id, at);
create index if not exists ai_calls_at on ai_calls(at);

create table if not exists assessments (booking_id uuid primary key references bookings on delete cascade, result jsonb not null, photos int not null, at timestamptz not null default now());

-- Company details for invoices, team roles, rental extensions
alter table orgs add column if not exists address text not null default '';
alter table orgs add column if not exists vat_id text not null default '';
alter table users add column if not exists role text not null default 'manager' check (role in ('manager','dispatcher','viewer'));
alter table users add column if not exists active boolean not null default true;
alter table bookings add column if not exists extend_to date;

-- One-time links. Only a hash is stored, like for sessions.
create table if not exists auth_tokens (
  token_hash text primary key, kind text not null check (kind in ('invite','reset')), org_id uuid not null references orgs on delete cascade,
  user_id uuid references users on delete cascade, email text not null, role text check (role in ('manager','dispatcher','viewer')), expires_at timestamptz not null
);

create table if not exists invoice_counters (series text primary key, n int not null);
create table if not exists invoices (
  id uuid primary key default gen_random_uuid(), key text not null unique, number text not null unique,
  kind text not null check (kind in ('rental','service','commission','subscription')),
  booking_id uuid references bookings, issuer_org uuid references orgs, recipient_org uuid not null references orgs,
  issuer jsonb not null, recipient jsonb not null, lines jsonb not null, period text not null,
  net bigint not null, vat_bp int not null, vat bigint not null, gross bigint not null, at timestamptz not null, check (net + vat = gross)
);
create index if not exists invoices_recipient on invoices(recipient_org, at desc);
create index if not exists invoices_issuer on invoices(issuer_org, at desc);
drop trigger if exists invoices_frozen on invoices;
create trigger invoices_frozen before update or delete on invoices for each row execute function ledger_is_append_only();

create table if not exists emails (
  id bigint generated always as identity primary key, recipient text not null, subject text not null, body text,
  attempts int not null default 0, next_at timestamptz not null default now(), sent_at timestamptz, error text
);
create index if not exists emails_due on emails(next_at) where sent_at is null;

create table if not exists api_keys (
  id uuid primary key default gen_random_uuid(), org_id uuid not null references orgs on delete cascade, name text not null,
  key_hash text not null unique, hint text not null, role text not null check (role in ('dispatcher','viewer')),
  created_at timestamptz not null default now(), last_used_at timestamptz
);
create table if not exists webhooks (
  id uuid primary key default gen_random_uuid(), org_id uuid not null references orgs on delete cascade, url text not null, secret text not null, created_at timestamptz not null default now()
);
create table if not exists deliveries (
  id uuid primary key default gen_random_uuid(), webhook_id uuid not null references webhooks on delete cascade, event text not null, payload jsonb not null,
  status text not null default 'waiting' check (status in ('waiting','delivered','failed')), attempts int not null default 0, next_at timestamptz not null default now(), error text, at timestamptz not null default now()
);
create index if not exists deliveries_due on deliveries(next_at) where status = 'waiting';
create index if not exists deliveries_hook on deliveries(webhook_id, at desc);
