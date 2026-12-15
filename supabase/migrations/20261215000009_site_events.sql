-- Lightweight, cookie-free visit & sandbox game counter (no PII / no IP stored)
create table if not exists public.site_events (
  id bigint generated always as identity primary key,
  event_type text not null check (event_type in ('visit', 'sandbox_game')),
  session_id text not null check (char_length(session_id) <= 64),
  path text not null default '/' check (char_length(path) <= 200),
  referrer text check (referrer is null or char_length(referrer) <= 200),
  meta text check (meta is null or char_length(meta) <= 100),
  created_at timestamptz not null default now()
);

create index if not exists site_events_type_created_idx
  on public.site_events (event_type, created_at desc);

alter table public.site_events enable row level security;

-- No SELECT/INSERT/UPDATE/DELETE policies for anon or authenticated:
-- clients write only through the validated RPC below; admin queries via SQL Editor.

create or replace function public.log_site_event(
  p_event_type text,
  p_session_id text,
  p_path text default '/',
  p_referrer text default null,
  p_meta text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_event_type not in ('visit', 'sandbox_game') then
    raise exception 'Invalid event_type';
  end if;

  insert into public.site_events (event_type, session_id, path, referrer, meta)
  values (
    p_event_type,
    left(coalesce(nullif(trim(p_session_id), ''), 'unknown'), 64),
    left(coalesce(nullif(trim(p_path), ''), '/'), 200),
    nullif(left(trim(coalesce(p_referrer, '')), 200), ''),
    nullif(left(trim(coalesce(p_meta, '')), 100), '')
  );
end;
$$;

revoke all on function public.log_site_event(text, text, text, text, text) from public;
grant execute on function public.log_site_event(text, text, text, text, text) to anon, authenticated;

create or replace view public.site_daily_stats
with (security_invoker = true) as
select
  date_trunc('day', created_at)::date as day,
  count(*) filter (where event_type = 'visit') as visits,
  count(distinct session_id) filter (where event_type = 'visit') as unique_sessions,
  count(*) filter (where event_type = 'sandbox_game') as sandbox_games
from public.site_events
group by 1
order by 1 desc;
