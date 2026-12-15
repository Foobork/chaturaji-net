-- Track last_seen_at on profiles so HTTP-only external bots appear in the Lobby Online list
alter table public.profiles
  add column if not exists last_seen_at timestamptz;

create index if not exists idx_profiles_bot_last_seen
  on public.profiles(last_seen_at desc)
  where is_bot = true and not is_house_bot;
