create table if not exists pins (
  id text primary key,
  colocator text,
  lat double precision,
  lon double precision,
  street text,
  city text,
  state text,
  zip text,
  brand text,
  systems jsonb not null default '[]'::jsonb,
  n_addresses integer,
  n_ein integer,
  n_types integer,
  tower boolean,
  notes text,
  fun_url text,
  source text
);

create table if not exists flags (
  id text primary key,
  pin_id text references pins(id),
  reason text,
  note text,
  created_at timestamptz
);

create table if not exists votes (
  id text primary key,
  pin_id text references pins(id),
  kind text not null default 'sketchy',
  name text not null default 'Anonymous',
  created_at timestamptz not null default now()
);

create table if not exists meta (
  k text primary key,
  v text
);

create table if not exists entities (
  pin_id text primary key references pins(id),
  data jsonb not null
);

create index if not exists votes_pin_id_idx on votes (pin_id);
create index if not exists votes_created_at_idx on votes (created_at);
create index if not exists flags_pin_id_idx on flags (pin_id);
