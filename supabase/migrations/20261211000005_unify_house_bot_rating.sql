-- Unify Flutteraji Gen 16 WASM into a single canonical rating & leaderboard entry
update public.profiles
set
  username = 'Flutteraji',
  display_name = 'Flutteraji Gen16'
where id = '00000000-0000-4000-8000-000000000001';

-- Sync secondary seat clone ratings to match the canonical Flutteraji profile
update public.profiles
set rating = (
  select rating from public.profiles where id = '00000000-0000-4000-8000-000000000001'
)
where id in (
  '00000000-0000-4000-8000-000000000002',
  '00000000-0000-4000-8000-000000000003'
);

-- Show only the canonical Flutteraji entry on the leaderboard (exclude secondary seat clones)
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
where not is_guest
  and id not in (
    '00000000-0000-4000-8000-000000000002'::uuid,
    '00000000-0000-4000-8000-000000000003'::uuid
  )
order by rating desc, wins desc;
