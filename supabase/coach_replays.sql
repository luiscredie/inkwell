-- AI coach, part 3: the Inkkeeper reads every game of a player who added it as their coach and whom an admin gave
-- the AI coach (private games included: a note on a private game is seen only by the player), and the native
-- duels.ink replays of those players are kept in the private bucket coach-replays (<player id>/<game id>.replay.gz),
-- written by duels-sync with the player's own duels.ink token, readable only by the Inkkeeper account.
-- Rollback: drop policy if exists "coach replays: the Inkkeeper reads" on storage.objects;
--           delete from storage.buckets where id = 'coach-replays' (after emptying it);
--           re-create "readers see game logs" and private.can_read_game without private.inkkeeper_reads;
--           drop function if exists private.inkkeeper_reads(uuid);
create or replace function private.inkkeeper_reads(p_owner uuid)
returns boolean
language sql stable security definer
set search_path = '' as $$
  select lower(coalesce((select auth.jwt() ->> 'email'), '')) = 'inkkeeper@inkwell.com.br'
     and exists (select 1 from public.ai_coach_access a where a.user_id = p_owner and a.enabled)
     and exists (select 1 from public.coach_links c where c.owner_id = p_owner and c.coach_email = 'inkkeeper@inkwell.com.br');
$$;
revoke all on function private.inkkeeper_reads(uuid) from public, anon;
grant execute on function private.inkkeeper_reads(uuid) to authenticated;

drop policy if exists "readers see game logs" on public.game_logs;
create policy "readers see game logs" on public.game_logs for select to authenticated using (
  ((select auth.uid()) = user_id) or (visibility = 'public')
  or ((visibility = 'friends') and (select private.are_friends(game_logs.user_id, (select auth.uid()))))
  or ((visibility = 'group') and (group_id is not null) and (select private.in_group(game_logs.group_id, (select auth.uid()))))
  or (select private.coach_sees(game_logs.user_id, game_logs.visibility, game_logs.coach_email, game_logs.coach_group_id))
  or (select private.inkkeeper_reads(game_logs.user_id)));

create or replace function private.can_read_game(p_owner uuid, p_game text)
returns boolean
language sql stable security definer
set search_path = '' as $$
  select p_owner = (select auth.uid())
      or exists (select 1 from public.game_logs g where g.user_id = p_owner and g.game_id = p_game and (
           g.visibility = 'public'
        or (g.visibility = 'friends' and private.are_friends(p_owner, (select auth.uid())))
        or (g.visibility = 'group' and g.group_id is not null and private.in_group(g.group_id, (select auth.uid())))
        or private.coach_sees(p_owner, g.visibility, g.coach_email, g.coach_group_id)
        or private.inkkeeper_reads(p_owner)));
$$;

insert into storage.buckets (id, name, public, file_size_limit)
values ('coach-replays', 'coach-replays', false, 1048576)
on conflict (id) do update set public = false, file_size_limit = 1048576;
drop policy if exists "coach replays: the Inkkeeper reads" on storage.objects;
create policy "coach replays: the Inkkeeper reads" on storage.objects for select to authenticated using (
  bucket_id = 'coach-replays'
  and (storage.foldername(name))[1] ~ '^[0-9a-f-]{36}$'
  and (select private.inkkeeper_reads(((storage.foldername(name))[1])::uuid)));

-- duels-sync (service role) asks which players get their native replays copied, and from when: an admin gave them the
-- AI coach and they added the Inkkeeper as their coach. Null = not now.
create or replace function public.coach_replay_since(p_user uuid)
returns timestamptz
language sql stable security definer
set search_path = '' as $$
  select a.since from public.ai_coach_access a
   where a.user_id = p_user and a.enabled
     and exists (select 1 from public.coach_links c where c.owner_id = p_user and c.coach_email = 'inkkeeper@inkwell.com.br');
$$;
revoke all on function public.coach_replay_since(uuid) from public, anon, authenticated;
grant execute on function public.coach_replay_since(uuid) to service_role;
