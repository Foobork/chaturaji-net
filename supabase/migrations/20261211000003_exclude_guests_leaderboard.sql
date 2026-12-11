-- Track guest (anonymous) accounts and exclude them from the persistent leaderboard
alter table public.profiles
  add column if not exists is_guest boolean not null default false;

update public.profiles p
set is_guest = true
from auth.users u
where p.id = u.id and coalesce(u.is_anonymous, false) = true;

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer set search_path = ''
as $$
declare
  base_name text;
  suffix text;
  guest_flag boolean;
begin
  guest_flag := coalesce(new.is_anonymous, false);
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
    insert into public.profiles (id, username, display_name, is_bot, is_guest)
    values (
      new.id,
      base_name,
      coalesce(new.raw_user_meta_data ->> 'full_name', base_name),
      coalesce((new.raw_user_meta_data ->> 'is_bot')::boolean, false),
      guest_flag
    );
  exception when unique_violation then
    suffix := substr(replace(new.id::text, '-', ''), 1, 4);
    insert into public.profiles (id, username, display_name, is_bot, is_guest)
    values (
      new.id,
      substr(base_name, 1, 19) || '_' || suffix,
      coalesce(new.raw_user_meta_data ->> 'full_name', base_name),
      coalesce((new.raw_user_meta_data ->> 'is_bot')::boolean, false),
      guest_flag
    );
  end;
  return new;
end;
$$;

revoke all on function public.handle_new_user() from public, anon, authenticated;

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
order by rating desc, wins desc;
