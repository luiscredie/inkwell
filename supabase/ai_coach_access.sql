-- Who may have the AI coach (the Inkkeeper commenting and answering on their games).
-- Only admins grant or remove it (admin_set_ai_coach); a player sees only their own row. A row with enabled = false
-- keeps the history of a removed access. The database itself refuses an Inkkeeper note on the game of a player
-- without access, whatever the client does.
-- Rollback: drop trigger if exists game_notes_ai_coach on public.game_notes;
--           drop function if exists private.ai_coach_gate(); drop function if exists public.admin_set_ai_coach(uuid, boolean, text);
--           drop function if exists public.admin_ai_coach(); drop table if exists public.ai_coach_access;
create table if not exists public.ai_coach_access (
  user_id uuid primary key references auth.users (id) on delete cascade,
  enabled boolean not null default true,
  note text check (char_length(note) <= 200),
  granted_by uuid references auth.users (id) on delete set null,
  updated_at timestamptz not null default now()
);
alter table public.ai_coach_access enable row level security;
revoke all on public.ai_coach_access from anon, authenticated;
grant select on public.ai_coach_access to authenticated;

drop policy if exists "players see their own AI coach access" on public.ai_coach_access;
create policy "players see their own AI coach access" on public.ai_coach_access
  for select to authenticated using (user_id = (select auth.uid()));
drop policy if exists "the coach account sees who has access" on public.ai_coach_access;
create policy "the coach account sees who has access" on public.ai_coach_access
  for select to authenticated using (lower((select auth.jwt() ->> 'email')) = 'inkkeeper@inkwell.com.br');
drop policy if exists "admins see AI coach access" on public.ai_coach_access;
create policy "admins see AI coach access" on public.ai_coach_access
  for select to authenticated using ((select private.is_admin()));

-- admins only: grant (true) or remove (false), with an optional note
create or replace function public.admin_set_ai_coach(p_user uuid, p_enabled boolean, p_note text default null)
returns void
language plpgsql security definer
set search_path = '' as $$
begin
  if not private.is_admin() then
    raise exception 'admins only' using errcode = '42501';
  end if;
  if not exists (select 1 from auth.users where id = p_user) then
    raise exception 'no such user';
  end if;
  insert into public.ai_coach_access (user_id, enabled, note, granted_by, updated_at)
  values (p_user, p_enabled, left(p_note, 200), auth.uid(), now())
  on conflict (user_id) do update
    set enabled = excluded.enabled, note = coalesce(excluded.note, public.ai_coach_access.note),
        granted_by = excluded.granted_by, updated_at = now();
end $$;
revoke all on function public.admin_set_ai_coach(uuid, boolean, text) from public, anon;
grant execute on function public.admin_set_ai_coach(uuid, boolean, text) to authenticated;

-- admins only: every user with their access state
create or replace function public.admin_ai_coach()
returns table (user_id uuid, display_name text, enabled boolean, note text, updated_at timestamptz)
language plpgsql stable security definer
set search_path = '' as $$
begin
  if not private.is_admin() then
    raise exception 'admins only' using errcode = '42501';
  end if;
  return query
    select u.id, p.display_name, coalesce(a.enabled, false), a.note, a.updated_at
      from auth.users u
      left join public.profiles p on p.user_id = u.id
      left join public.ai_coach_access a on a.user_id = u.id
     where lower(u.email) <> 'inkkeeper@inkwell.com.br'
     order by coalesce(a.enabled, false) desc, p.display_name;
end $$;
revoke all on function public.admin_ai_coach() from public, anon;
grant execute on function public.admin_ai_coach() to authenticated;

-- the Inkkeeper writes only on the games of players with access
create or replace function private.ai_coach_gate()
returns trigger
language plpgsql security definer
set search_path = '' as $$
begin
  if exists (select 1 from auth.users u where u.id = new.author and lower(u.email) = 'inkkeeper@inkwell.com.br')
     and not exists (select 1 from public.ai_coach_access a where a.user_id = new.owner_id and a.enabled) then
    raise exception 'AI coach not enabled for this player' using errcode = '42501';
  end if;
  return new;
end $$;
revoke all on function private.ai_coach_gate() from public, anon, authenticated;
drop trigger if exists game_notes_ai_coach on public.game_notes;
create trigger game_notes_ai_coach
  before insert on public.game_notes
  for each row execute function private.ai_coach_gate();

-- start: the players who already added the Inkkeeper as their coach and are admins (today: the site owner)
insert into public.ai_coach_access (user_id, enabled, note)
select l.owner_id, true, 'primeiro acesso'
  from public.coach_links l join public.admins a on a.user_id = l.owner_id
 where l.coach_email = 'inkkeeper@inkwell.com.br'
on conflict (user_id) do nothing;
