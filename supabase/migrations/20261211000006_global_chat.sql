-- Global lobby/sandbox chat with RLS and Realtime streaming
create table if not exists public.chat_messages (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles(id) on delete cascade,
  body text not null check (length(trim(body)) between 1 and 280),
  created_at timestamptz not null default now()
);

create index if not exists idx_chat_messages_created
  on public.chat_messages(created_at desc);

alter table public.chat_messages enable row level security;

create policy "Global chat is publicly readable"
  on public.chat_messages for select using (true);

create policy "Authenticated users can send chat messages"
  on public.chat_messages for insert
  to authenticated
  with check ((select auth.uid()) = user_id);

alter publication supabase_realtime add table public.chat_messages;
