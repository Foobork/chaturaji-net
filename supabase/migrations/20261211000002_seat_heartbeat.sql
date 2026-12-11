-- Track seat liveness so disconnected players are swept from open tables after 30s
alter table public.room_seats
  add column if not exists last_seen_at timestamptz not null default now();

create index if not exists idx_room_seats_last_seen
  on public.room_seats(last_seen_at);
