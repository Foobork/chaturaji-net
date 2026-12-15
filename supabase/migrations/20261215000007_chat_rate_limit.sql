-- Enforce a 2-second cooldown between Global Chat messages per user
create or replace function public.enforce_chat_rate_limit()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if exists (
    select 1
    from public.chat_messages
    where user_id = new.user_id
      and created_at > now() - interval '2 seconds'
  ) then
    raise exception 'Please wait a moment before sending another message.'
      using errcode = 'P0001';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_chat_rate_limit on public.chat_messages;
create trigger trg_chat_rate_limit
  before insert on public.chat_messages
  for each row execute procedure public.enforce_chat_rate_limit();
