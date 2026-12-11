-- =====================================================================
-- Cycle & PCOD Tracker — database schema for Supabase (PostgreSQL)
--
-- Paste this whole file into Supabase → SQL Editor → New query → Run.
-- It is safe to run more than once.
--
-- Privacy model (enforced by the database itself, not just the app):
--   * Row Level Security (RLS) is ON for every table, so by default
--     nobody can read anything.
--   * The owner (the signed-in user whose id is on the row) can read
--     and write their own rows.
--   * Someone else can only READ a person's rows if that person has
--     added their email to the `shares` table. Removing the email
--     removes access immediately. Viewers can never write.
-- =====================================================================

-- ---------- Tables ----------------------------------------------------

create table if not exists public.profiles (
  user_id        uuid primary key references auth.users(id) on delete cascade,
  display_name   text,
  settings       jsonb not null default '{}'::jsonb,   -- cycle defaults, toggles
  updated_at     timestamptz not null default now()
);

create table if not exists public.symptoms (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users(id) on delete cascade default auth.uid(),
  name        text not null,
  category    text not null default 'Other',
  sort        int  not null default 0,
  active      boolean not null default true,
  created_at  timestamptz not null default now()
);

create table if not exists public.daily_logs (
  user_id        uuid not null references auth.users(id) on delete cascade default auth.uid(),
  log_date       date not null,
  flow           text check (flow in ('none','spotting','light','medium','heavy')),
  symptoms       jsonb not null default '{}'::jsonb,  -- { "<symptom id>": 1|2|3 }  (mild/moderate/severe)
  mood           smallint check (mood between 1 and 5),
  energy         smallint check (energy between 1 and 5),
  sleep_hours    numeric(4,1),
  weight_kg      numeric(5,1),
  exercise_min   int,
  meds_taken     jsonb not null default '[]'::jsonb,  -- [ "<medication id>", ... ]
  notes          text,
  created_at     timestamptz not null default now(),   -- when the day was first logged (rewards use this)
  updated_at     timestamptz not null default now(),
  primary key (user_id, log_date)
);
-- Added after launch: safe to run on an existing database.
alter table public.daily_logs add column if not exists created_at timestamptz not null default now();

create table if not exists public.medications (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users(id) on delete cascade default auth.uid(),
  name        text not null,
  dose        text,
  schedule    text,
  started_on  date,
  ended_on    date,
  notes       text,
  active      boolean not null default true,
  created_at  timestamptz not null default now()
);

create table if not exists public.health_records (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references auth.users(id) on delete cascade default auth.uid(),
  record_date  date not null,
  kind         text not null default 'note' check (kind in ('appointment','lab','scan','note')),
  title        text not null,
  details      text,
  created_at   timestamptz not null default now()
);

-- Journal: private writing. Deliberately has NO "shared read" rule below,
-- so it stays visible only to its owner even when the tracker is shared.
create table if not exists public.journal_entries (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users(id) on delete cascade default auth.uid(),
  entry_date  date not null,
  body        text not null,
  mood        smallint check (mood between 1 and 5),
  prompt      text,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create table if not exists public.shares (
  owner_id      uuid not null references auth.users(id) on delete cascade default auth.uid(),
  viewer_email  text not null,
  created_at    timestamptz not null default now(),
  primary key (owner_id, viewer_email)
);

-- Emails are always compared in lower case.
create or replace function public.lower_viewer_email() returns trigger
language plpgsql as $$
begin
  new.viewer_email := lower(trim(new.viewer_email));
  return new;
end $$;

drop trigger if exists shares_lower_email on public.shares;
create trigger shares_lower_email before insert or update on public.shares
  for each row execute function public.lower_viewer_email();

-- ---------- Helper: "has <owner> shared with the signed-in user?" -----
-- SECURITY DEFINER lets the check read `shares` without exposing it.
create or replace function public.is_shared_with_me(owner uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.shares s
    where s.owner_id = owner
      and s.viewer_email = lower(coalesce(auth.jwt() ->> 'email', ''))
  );
$$;

-- ---------- Row Level Security ---------------------------------------

alter table public.profiles       enable row level security;
alter table public.symptoms       enable row level security;
alter table public.daily_logs     enable row level security;
alter table public.medications    enable row level security;
alter table public.health_records enable row level security;
alter table public.shares         enable row level security;
alter table public.journal_entries enable row level security;

-- profiles
drop policy if exists "own profile"    on public.profiles;
drop policy if exists "shared profile" on public.profiles;
create policy "own profile"    on public.profiles for all
  using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy "shared profile" on public.profiles for select
  using (public.is_shared_with_me(user_id));

-- symptoms / daily_logs / medications / health_records: same two rules
do $$
declare t text;
begin
  foreach t in array array['symptoms','daily_logs','medications','health_records'] loop
    execute format('drop policy if exists "own rows" on public.%I', t);
    execute format('drop policy if exists "shared read" on public.%I', t);
    execute format('create policy "own rows" on public.%I for all
                      using (user_id = auth.uid()) with check (user_id = auth.uid())', t);
    execute format('create policy "shared read" on public.%I for select
                      using (public.is_shared_with_me(user_id))', t);
  end loop;
end $$;

-- journal_entries: owner only, never shared
drop policy if exists "own journal" on public.journal_entries;
create policy "own journal" on public.journal_entries for all
  using (user_id = auth.uid()) with check (user_id = auth.uid());

-- shares: the owner manages their list; a viewer can see who shared with them
drop policy if exists "owner manages shares" on public.shares;
drop policy if exists "viewer sees own shares" on public.shares;
create policy "owner manages shares" on public.shares for all
  using (owner_id = auth.uid()) with check (owner_id = auth.uid());
create policy "viewer sees own shares" on public.shares for select
  using (viewer_email = lower(coalesce(auth.jwt() ->> 'email', '')));

-- ---------- Account deletion -----------------------------------------
-- Lets a signed-in person permanently delete their own account.
-- Every table above references auth.users with ON DELETE CASCADE, so all
-- of their logs, symptoms, medicines, records and shares go with it.
create or replace function public.delete_my_account() returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Not signed in'; end if;
  delete from auth.users where id = auth.uid();
end $$;
revoke all on function public.delete_my_account() from public, anon;
grant execute on function public.delete_my_account() to authenticated;

-- ---------- Explicit access grants -----------------------------------
-- The project was created with "Grant API access to new tables
-- automatically" switched OFF, so nothing is reachable unless granted here.
-- Only signed-in users ("authenticated") get table access, and Row Level
-- Security above still limits them to their own rows (or rows shared with
-- them). People who aren't signed in ("anon") get nothing at all.
grant usage on schema public to authenticated;
grant select, insert, update, delete on
  public.profiles, public.symptoms, public.daily_logs, public.medications,
  public.health_records, public.journal_entries, public.shares
  to authenticated;
revoke all on
  public.profiles, public.symptoms, public.daily_logs, public.medications,
  public.health_records, public.journal_entries, public.shares
  from anon;
grant execute on function public.is_shared_with_me(uuid) to authenticated;
revoke all on function public.is_shared_with_me(uuid) from public, anon;
