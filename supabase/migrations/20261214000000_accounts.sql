-- AI Tool Map accounts: profiles and Stack Maps, synced across devices.
-- Run this once in your Supabase project (SQL Editor > New query > paste > Run),
-- or with the Supabase CLI: supabase db push.

-- Profile settings, one row per user.
create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  name text not null default '',
  company text not null default '',
  role text not null default '',
  industry text not null default '',
  theme text not null default 'system' check (theme in ('system', 'light', 'dark')),
  updated_at timestamptz not null default now()
);

-- Stack Maps. Ids are made in the browser so maps can be created offline.
-- Deleting a map sets deleted_at, so the delete reaches the user's other devices.
create table if not exists public.stack_maps (
  id uuid primary key,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 80),
  tools text[] not null default '{}',
  is_default boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
create index if not exists stack_maps_user_idx on public.stack_maps (user_id, updated_at desc);
-- At most one live default map ("My Stack") per user.
create unique index if not exists stack_maps_one_default on public.stack_maps (user_id) where is_default and deleted_at is null;

-- Row level security: each user can only see and change their own rows.
alter table public.profiles enable row level security;
alter table public.stack_maps enable row level security;

drop policy if exists "own profile" on public.profiles;
create policy "own profile" on public.profiles
  for all to authenticated
  using ((select auth.uid()) = id)
  with check ((select auth.uid()) = id);

drop policy if exists "own stack maps" on public.stack_maps;
create policy "own stack maps" on public.stack_maps
  for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

-- Create an empty profile when someone signs up.
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id) values (new.id) on conflict (id) do nothing;
  return new;
end;
$$;
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- Let a signed-in user delete their own account (profiles and maps go with it).
create or replace function public.delete_my_account()
returns void language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'not signed in'; end if;
  delete from auth.users where id = auth.uid();
end;
$$;
revoke all on function public.delete_my_account() from public, anon;
grant execute on function public.delete_my_account() to authenticated;

-- Live updates, so a change on one device shows up on the others right away.
do $$ begin
  alter publication supabase_realtime add table public.stack_maps, public.profiles;
exception when duplicate_object then null; end $$;
