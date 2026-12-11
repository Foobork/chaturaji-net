-- Support table creators adding built-in house WASM bots to fill empty seats
alter table public.profiles
  add column if not exists is_house_bot boolean not null default false;

alter table public.games
  add column if not exists host_id uuid references public.profiles(id) on delete set null;

-- Seed 3 deterministic built-in Flutteraji house bot accounts
do $$
declare
  bot_ids uuid[] := array[
    '00000000-0000-4000-8000-000000000001'::uuid,
    '00000000-0000-4000-8000-000000000002'::uuid,
    '00000000-0000-4000-8000-000000000003'::uuid
  ];
  bot_names text[] := array['Flutteraji-1', 'Flutteraji-2', 'Flutteraji-3'];
  i int;
begin
  for i in 1..3 loop
    insert into auth.users (
      instance_id,
      id,
      aud,
      role,
      email,
      encrypted_password,
      email_confirmed_at,
      raw_app_meta_data,
      raw_user_meta_data,
      created_at,
      updated_at
    )
    values (
      '00000000-0000-0000-0000-000000000000',
      bot_ids[i],
      'authenticated',
      'authenticated',
      lower(bot_names[i]) || '@bots.chaturaji.local',
      '',
      now(),
      '{"provider":"email","providers":["email"]}'::jsonb,
      jsonb_build_object('username', bot_names[i], 'full_name', bot_names[i], 'is_bot', true),
      now(),
      now()
    )
    on conflict (id) do nothing;

    update public.profiles
    set
      username = bot_names[i],
      display_name = bot_names[i],
      is_bot = true,
      is_house_bot = true,
      is_guest = false,
      engine_name = 'Flutteraji Gen16 WASM'
    where id = bot_ids[i];
  end loop;
end;
$$;
