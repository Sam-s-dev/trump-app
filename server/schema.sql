-- WARNOX : le serveur ne stocke que du contenu chiffré sur le téléphone.
create table if not exists users (
  id          uuid primary key default gen_random_uuid(),
  email       text not null unique,
  salt        text not null,
  auth_hash   text not null,
  rec_hash    text not null,
  keys        jsonb not null,
  counters    jsonb not null default '{}',
  created_at  timestamptz not null default now()
);

create table if not exists sessions (
  token_hash  text primary key,
  user_id     uuid not null references users(id) on delete cascade,
  expires_at  timestamptz not null
);
create index if not exists sessions_user on sessions(user_id);

create sequence if not exists change_seq;

create table if not exists docs (
  id          uuid primary key,
  user_id     uuid not null references users(id) on delete cascade,
  head        text not null,
  dek         text not null,
  body        text not null,
  rev         integer not null,
  gone        boolean not null default false,
  seq         bigint not null default nextval('change_seq'),
  updated_at  timestamptz not null default now()
);
create index if not exists docs_user_seq on docs(user_id, seq);

create table if not exists files (
  id          uuid primary key,
  user_id     uuid not null references users(id) on delete cascade,
  doc_id      uuid not null,
  size        bigint not null check (size > 0),
  ready       boolean not null default false,
  seq         bigint not null default nextval('change_seq'),
  created_at  timestamptz not null default now()
);
create index if not exists files_user_seq on files(user_id, seq);
create index if not exists files_doc on files(doc_id);

-- Fichiers à effacer du stockage : gardés ici jusqu'à ce que l'effacement ait réussi.
create table if not exists trash_objects (
  key         text primary key,
  queued_at   timestamptz not null default now()
);

create table if not exists login_attempts (
  email       text not null,
  at          timestamptz not null default now()
);
create index if not exists login_attempts_email on login_attempts(email, at);
