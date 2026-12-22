-- Push in the iPhone app (APNs). The app has no web push, so it registers with Apple and keeps the device token here;
-- push-send sends the same notices to these tokens. Run after push.sql.

create table if not exists public.push_devices (
  token text primary key
    check (token ~ '^[0-9a-f]{64,200}$'),
  user_id uuid not null
    references auth.users(id)
    on delete cascade,
  platform text not null default 'ios'
    check (platform in ('ios')),
  created_at timestamptz not null
    default now());
create index if not exists push_devices_user
  on public.push_devices (user_id);
alter table public.push_devices
  enable row level security;   -- no policies: only the functions below touch it

create or replace function
  public.save_push_device(p_token text)
returns void
language plpgsql security definer
set search_path = '' as $$
begin
  if auth.uid() is null then
    raise exception 'authentication_required'
      using errcode = '42501';
  end if;
  insert into public.push_devices (token, user_id)
  values (lower(p_token), auth.uid())
  on conflict (token) do update
    set user_id = excluded.user_id,
        created_at = now();
end $$;

create or replace function
  public.delete_push_device(p_token text)
returns void
language sql security definer
set search_path = '' as $$
  delete from public.push_devices
   where token = lower(p_token)
     and user_id = auth.uid();
$$;

-- push-send: Apple said the token is gone
create or replace function
  public.push_device_gone(
    p_token text, p_key text)
returns void
language plpgsql security definer
set search_path = '' as $$
begin
  if p_key is null
     or p_key <> private.push_key() then
    raise exception 'not allowed'
      using errcode = '42501';
  end if;
  delete from public.push_devices
   where token = lower(p_token);
end $$;

-- push_payload: the same as push.sql, plus the
-- person's iPhone tokens ('apns')
create or replace function
  public.push_payload(p_id uuid, p_key text)
returns jsonb
language plpgsql stable security definer
set search_path = '' as $$
declare n public.notifications; t text;
begin
  if p_key is null
     or p_key <> private.push_key() then
    raise exception 'not allowed'
      using errcode = '42501';
  end if;
  select * into n
    from public.notifications where id = p_id;
  if n.id is null then return null; end if;
  t := coalesce(n.ref->>'text', (
    select left(p.body, 80)
      from public.posts p
     where p.id::text = n.ref->>'post'), (
    select e.title from public.events e
     where e.id::text = n.ref->>'event'));
  return jsonb_build_object(
    'kind', n.kind, 'ref', n.ref,
    'text', t,
    'vapid', (select decrypted_secret
      from vault.decrypted_secrets
     where name = 'vapid_private'),
    'actor', (select display_name
      from public.profiles
     where user_id = n.actor),
    'unread', (select count(*)
      from public.notifications x
     where x.user_id = n.user_id
       and x.read_at is null),
    'subs', coalesce((
      select jsonb_agg(jsonb_build_object(
        'endpoint', s.endpoint,
        'p256dh', s.p256dh,
        'auth', s.auth))
        from public.push_subs s
       where s.user_id = n.user_id),
      '[]'::jsonb),
    'apns', coalesce((
      select jsonb_agg(d.token)
        from public.push_devices d
       where d.user_id = n.user_id),
      '[]'::jsonb));
end $$;

-- each new notice -> push-send, now also for
-- people who only have the iPhone app on
create or replace function
  private.push_notify()
returns trigger
language plpgsql security definer
set search_path = '' as $$
begin
  if new.kind <> 'comment_like'
     and (exists (select 1
       from public.push_subs
      where user_id = new.user_id)
     or exists (select 1
       from public.push_devices
      where user_id = new.user_id)) then
    perform net.http_post(
      url := 'https://sorefaetiaebmjploanp'
        || '.supabase.co/functions/v1/'
        || 'push-send',
      body := jsonb_build_object(
        'id', new.id),
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'x-push-key', private.push_key()));
  end if;
  return new;
end $$;

revoke all on function
  public.save_push_device(text)
  from public, anon;
grant execute on function
  public.save_push_device(text)
  to authenticated;
revoke all on function
  public.delete_push_device(text)
  from public, anon;
grant execute on function
  public.delete_push_device(text)
  to authenticated;
revoke all on function
  public.push_device_gone(text, text)
  from public;
grant execute on function
  public.push_device_gone(text, text)
  to service_role;
