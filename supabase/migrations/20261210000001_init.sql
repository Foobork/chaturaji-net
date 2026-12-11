-- chaturaji.net initial schema
-- 4-player Chaturaji arena for humans and bots

create extension if not exists pgcrypto;

-- ============================================================
-- Profiles (humans & bot accounts)
-- ============================================================
create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  username text not null unique check (username ~ '^[a-zA-Z0-9_-]{3,24}$'),
  display_name text,
  is_bot boolean not null default false,
  engine_name text,
  rating integer not null default 1500,
  games_played integer not null default 0,
  wins integer not null default 0,
  created_at timestamptz not null default now()
);

-- Automatically provision a profile on auth.users signup (including anonymous guests)
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer set search_path = ''
as $$
declare
  base_name text;
  suffix text;
begin
  base_name := coalesce(
    new.raw_user_meta_data ->> 'username',
    new.raw_user_meta_data ->> 'user_name',
    'player_' || substr(replace(new.id::text, '-', ''), 1, 8)
  );
  base_name := regexp_replace(base_name, '[^a-zA-Z0-9_-]', '', 'g');
  if length(base_name) < 3 then
    base_name := 'player_' || substr(replace(new.id::text, '-', ''), 1, 8);
  end if;
  base_name := substr(base_name, 1, 20);

  begin
    insert into public.profiles (id, username, display_name, is_bot)
    values (
      new.id,
      base_name,
      coalesce(new.raw_user_meta_data ->> 'full_name', base_name),
      coalesce((new.raw_user_meta_data ->> 'is_bot')::boolean, false)
    );
  exception when unique_violation then
    suffix := substr(replace(new.id::text, '-', ''), 1, 4);
    insert into public.profiles (id, username, display_name, is_bot)
    values (
      new.id,
      substr(base_name, 1, 19) || '_' || suffix,
      coalesce(new.raw_user_meta_data ->> 'full_name', base_name),
      coalesce((new.raw_user_meta_data ->> 'is_bot')::boolean, false)
    );
  end;
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute procedure public.handle_new_user();

revoke all on function public.handle_new_user() from public, anon, authenticated;

-- ============================================================
-- Bot API Tokens (hashed with SHA-256; raw token never stored)
-- ============================================================
create table public.bot_tokens (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  name text not null check (length(name) between 1 and 64),
  token_hash text not null unique,
  token_prefix text not null,
  last_used_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz not null default now()
);

create index idx_bot_tokens_user on public.bot_tokens(user_id);

-- ============================================================
-- Rooms & Seats (4-player lobby)
-- ============================================================
create table public.rooms (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(name) between 1 and 64),
  host_id uuid not null references public.profiles(id) on delete cascade,
  status text not null default 'open' check (status in ('open', 'in_game', 'closed')),
  pool text not null default 'mixed' check (pool in ('human', 'bot', 'mixed')),
  initial_time_ms integer not null default 180000 check (initial_time_ms between 10000 and 3600000),
  increment_ms integer not null default 2000 check (increment_ms between 0 and 60000),
  rated boolean not null default true,
  game_id uuid,
  created_at timestamptz not null default now()
);

create index idx_rooms_status on public.rooms(status, created_at desc);

create table public.room_seats (
  room_id uuid not null references public.rooms(id) on delete cascade,
  seat text not null check (seat in ('r', 'b', 'y', 'g')),
  player_id uuid not null references public.profiles(id) on delete cascade,
  joined_at timestamptz not null default now(),
  primary key (room_id, seat),
  unique (room_id, player_id)
);

-- ============================================================
-- Games & Move Log
-- ============================================================
create table public.games (
  id uuid primary key default gen_random_uuid(),
  room_id uuid references public.rooms(id) on delete set null,
  status text not null default 'active' check (status in ('active', 'finished', 'aborted')),
  pool text not null default 'mixed' check (pool in ('human', 'bot', 'mixed')),
  rated boolean not null default true,
  initial_time_ms integer not null,
  increment_ms integer not null,
  red_id uuid not null references public.profiles(id),
  blue_id uuid not null references public.profiles(id),
  yellow_id uuid not null references public.profiles(id),
  green_id uuid not null references public.profiles(id),
  fen text not null,
  turn text not null check (turn in ('r', 'b', 'y', 'g')),
  ply integer not null default 0,
  half_move_clock integer not null default 0,
  points_r integer not null default 0,
  points_b integer not null default 0,
  points_y integer not null default 0,
  points_g integer not null default 0,
  clock_r_ms integer not null,
  clock_b_ms integer not null,
  clock_y_ms integer not null,
  clock_g_ms integer not null,
  last_move_at timestamptz not null default now(),
  termination text,
  winners text[],
  created_at timestamptz not null default now(),
  finished_at timestamptz
);

create index idx_games_status on public.games(status, created_at desc);

alter table public.rooms
  add constraint rooms_game_id_fkey
  foreign key (game_id) references public.games(id) on delete set null;

create table public.game_moves (
  id bigint generated always as identity primary key,
  game_id uuid not null references public.games(id) on delete cascade,
  ply integer not null,
  seat text not null check (seat in ('r', 'b', 'y', 'g')),
  uci text not null,
  fen_after text not null,
  capture_points integer not null default 0,
  check_bonus integer not null default 0,
  clock_after_ms integer not null,
  created_at timestamptz not null default now(),
  unique (game_id, ply)
);

create index idx_game_moves_game on public.game_moves(game_id, ply asc);

-- ============================================================
-- Leaderboard View
-- ============================================================
create or replace view public.leaderboard
with (security_invoker = true) as
select
  id,
  username,
  display_name,
  is_bot,
  engine_name,
  rating,
  games_played,
  wins,
  rank() over (order by rating desc, wins desc) as global_rank
from public.profiles
order by rating desc, wins desc;

-- ============================================================
-- Row-Level Security (RLS)
-- ============================================================
alter table public.profiles enable row level security;
alter table public.bot_tokens enable row level security;
alter table public.rooms enable row level security;
alter table public.room_seats enable row level security;
alter table public.games enable row level security;
alter table public.game_moves enable row level security;

-- Open read access for public arena tables (spectating, lobbies, archives)
create policy "Profiles are publicly viewable"
  on public.profiles for select using (true);

create policy "Users can update own profile"
  on public.profiles for update
  to authenticated
  using ((select auth.uid()) = id)
  with check ((select auth.uid()) = id);

create policy "Users can view own bot tokens"
  on public.bot_tokens for select
  to authenticated
  using ((select auth.uid()) = user_id);

create policy "Users can delete own bot tokens"
  on public.bot_tokens for delete
  to authenticated
  using ((select auth.uid()) = user_id);

create policy "Rooms are publicly viewable"
  on public.rooms for select using (true);

create policy "Room seats are publicly viewable"
  on public.room_seats for select using (true);

create policy "Games are publicly viewable"
  on public.games for select using (true);

create policy "Game moves are publicly viewable"
  on public.game_moves for select using (true);

-- Note: Inserts/updates on rooms, room_seats, games, game_moves, and bot_tokens
-- are performed exclusively by authoritative Edge Functions using the service role.

-- ============================================================
-- Supabase Realtime Publication
-- ============================================================
alter publication supabase_realtime add table public.rooms;
alter publication supabase_realtime add table public.room_seats;
alter publication supabase_realtime add table public.games;
alter publication supabase_realtime add table public.game_moves;
