-- AI coach access, part 2: from which day the Inkkeeper comments a player's games, and what the admin panel shows.
-- Granting (again) starts at the beginning of that day in Brasília: only games played from then on get comments.
-- admin_ai_coach also says whether the player added the Inkkeeper as their coach (their consent: coach_links),
-- since without that the Inkkeeper does not comment their games.
-- Rollback: alter table public.ai_coach_access drop column if exists since; then re-run supabase/ai_coach_access.sql.
alter table public.ai_coach_access
  add column if not exists since timestamptz not null
  default (date_trunc('day', now() at time zone 'America/Sao_Paulo') at time zone 'America/Sao_Paulo');

create or replace function public.admin_set_ai_coach(p_user uuid, p_enabled boolean, p_note text default null)
returns void
language plpgsql security definer
set search_path = '' as $$
declare
  today timestamptz := date_trunc('day', now() at time zone 'America/Sao_Paulo') at time zone 'America/Sao_Paulo';
begin
  if not private.is_admin() then
    raise exception 'admins only' using errcode = '42501';
  end if;
  if not exists (select 1 from auth.users where id = p_user) then
    raise exception 'no such user';
  end if;
  insert into public.ai_coach_access (user_id, enabled, note, granted_by, updated_at, since)
  values (p_user, p_enabled, left(p_note, 200), auth.uid(), now(), today)
  on conflict (user_id) do update
    set since = case when p_enabled and not public.ai_coach_access.enabled then today else public.ai_coach_access.since end,
        enabled = excluded.enabled, note = coalesce(excluded.note, public.ai_coach_access.note),
        granted_by = excluded.granted_by, updated_at = now();
end $$;
revoke all on function public.admin_set_ai_coach(uuid, boolean, text) from public, anon;
grant execute on function public.admin_set_ai_coach(uuid, boolean, text) to authenticated;

drop function if exists public.admin_ai_coach();
create function public.admin_ai_coach()
returns table (user_id uuid, display_name text, enabled boolean, since timestamptz, linked boolean, note text, updated_at timestamptz)
language plpgsql stable security definer
set search_path = '' as $$
begin
  if not private.is_admin() then
    raise exception 'admins only' using errcode = '42501';
  end if;
  return query
    select u.id, p.display_name, coalesce(a.enabled, false), a.since,
           exists (select 1 from public.coach_links c where c.owner_id = u.id and c.coach_email = 'inkkeeper@inkwell.com.br'),
           a.note, a.updated_at
      from auth.users u
      left join public.profiles p on p.user_id = u.id
      left join public.ai_coach_access a on a.user_id = u.id
     where lower(u.email) <> 'inkkeeper@inkwell.com.br'
     order by coalesce(a.enabled, false) desc, p.display_name;
end $$;
revoke all on function public.admin_ai_coach() from public, anon;
grant execute on function public.admin_ai_coach() to authenticated;
