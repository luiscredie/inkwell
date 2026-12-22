-- Lembrete por e-mail para completar o perfil (17/12/2026, pedido do Luis).
-- Quem ainda não escolheu um endereço (@) ou não confirmou 18+ recebe um e-mail a cada 15 dias, no máximo 4 vezes,
-- até completar o perfil ou tocar em "não quero mais receber". Quem envia é a função profile-reminders (Gmail do Inkwell,
-- porta 465), chamada uma vez por dia pelo pg_cron com a mesma chave das outras tarefas (private.push_key()).

create table if not exists private.profile_reminders (
  user_id uuid primary key references auth.users(id) on delete cascade,
  sent_count integer not null default 0,
  last_sent_at timestamptz,
  opted_out boolean not null default false,
  token text not null unique default encode(extensions.gen_random_bytes(16), 'hex')
);
alter table private.profile_reminders enable row level security;

-- Who is due today: confirmed e-mail, real account at least 2 days old, profile not complete, fewer than 4 sent,
-- the last one 15+ days ago, not opted out. The review and Inkkeeper accounts never get it. At most 50 a day.
create or replace function public.profile_reminders_due(p_key text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare out jsonb;
begin
  if p_key is null or p_key <> private.push_key() then raise exception 'not allowed' using errcode = '42501'; end if;
  insert into private.profile_reminders (user_id)
  select u.id from auth.users u
   where u.email_confirmed_at is not null and u.deleted_at is null
     and not exists (select 1 from private.profile_reminders r where r.user_id = u.id)
  on conflict do nothing;
  select coalesce(jsonb_agg(jsonb_build_object(
           'user_id', u.id, 'email', u.email, 'name', nullif(btrim(p.display_name), ''),
           'no_handle', p.handle is null, 'no_adult', not coalesce(p.adult, false),
           'token', r.token, 'n', r.sent_count + 1)), '[]'::jsonb)
    into out
    from (select r.* from private.profile_reminders r
            join auth.users u on u.id = r.user_id
            left join public.profiles p on p.user_id = r.user_id
           where not r.opted_out and r.sent_count < 4
             and (r.last_sent_at is null or r.last_sent_at < now() - interval '15 days')
             and u.email_confirmed_at is not null and u.deleted_at is null
             and u.created_at < now() - interval '2 days'
             and lower(u.email) not in ('inkwell.lorcana+revisao@gmail.com', 'inkkeeper@inkwell.com.br')
             and not coalesce(p.is_mock, false) and not coalesce(p.hidden_by_admin, false)
             and (p.user_id is null or p.handle is null or not p.adult)
           order by r.last_sent_at nulls first, u.created_at
           limit 50) r
    join auth.users u on u.id = r.user_id
    left join public.profiles p on p.user_id = r.user_id;
  return out;
end $$;
revoke all on function public.profile_reminders_due(text) from public, anon, authenticated;
grant execute on function public.profile_reminders_due(text) to service_role;

create or replace function public.profile_reminder_sent(p_key text, p_user uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if p_key is null or p_key <> private.push_key() then raise exception 'not allowed' using errcode = '42501'; end if;
  update private.profile_reminders set sent_count = sent_count + 1, last_sent_at = now() where user_id = p_user;
end $$;
revoke all on function public.profile_reminder_sent(text, uuid) from public, anon, authenticated;
grant execute on function public.profile_reminder_sent(text, uuid) to service_role;

-- "Não quero mais receber": the link in the e-mail carries the person's own token (32 hex), no sign-in needed.
create or replace function public.profile_reminders_stop(p_token text)
returns boolean language sql security definer set search_path = '' as $$
  update private.profile_reminders set opted_out = true where token = p_token and p_token ~ '^[0-9a-f]{32}$' returning true;
$$;
revoke all on function public.profile_reminders_stop(text) from public;
grant execute on function public.profile_reminders_stop(text) to anon, authenticated;

select cron.schedule('inkwell-profile-reminders', '23 14 * * *', $cron$
  select net.http_post(
    url := 'https://sorefaetiaebmjploanp.supabase.co/functions/v1/profile-reminders',
    body := '{}'::jsonb,
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-push-key', private.push_key()),
    timeout_milliseconds := 120000);
$cron$);
