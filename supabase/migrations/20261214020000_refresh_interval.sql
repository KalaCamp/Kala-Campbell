-- How often the app re-checks usage figures for this user (set in Profile settings).
alter table public.profiles add column if not exists refresh text not null default 'manual'
  check (refresh in ('manual', 'daily', 'weekly', 'monthly', 'version'));
