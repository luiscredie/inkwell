-- Performance (auditoria de 16/12/2026, itens 2 e 3; aprovado pelo Luis). Safe to run more than once.
--
-- 2. game_logs: the duels.ink sync asks for the newest game of a source (supabase/functions/duels-sync/sync.ts:
--    order=played_at.desc.nullslast&limit=1). No index matched "source" + "desc nulls last", so Postgres read and
--    unpacked every game of the player (755 ms for 1,638 games, every 30 minutes per account). Jogos and Amigos also
--    order by played_at desc nulls last. These two indexes give that order straight from the index.
create index if not exists game_logs_user_source_played_nl on public.game_logs (user_id, source, played_at desc nulls last);
create index if not exists game_logs_user_played_nl on public.game_logs (user_id, played_at desc nulls last);

-- 3. inkwell_profiles: two sets of identical owner policies. The old "own rows - *" (made by hand, not in the repo)
--    call auth.uid() once per row; the repo's "owners can * profiles" (supabase/inkwell_profiles.sql) already use
--    (select auth.uid()) and stay. Dropping the duplicates changes nobody's access.
drop policy if exists "own rows - select" on public.inkwell_profiles;
drop policy if exists "own rows - insert" on public.inkwell_profiles;
drop policy if exists "own rows - update" on public.inkwell_profiles;
drop policy if exists "own rows - delete" on public.inkwell_profiles;

--    coach_links: the coach's e-mail is read once per query, not once per row (same rule as supabase/coach_review.sql).
drop policy if exists "coaches see who shared with them" on public.coach_links;
create policy "coaches see who shared with them" on public.coach_links for select to authenticated
  using (coach_email = (select lower(auth.jwt() ->> 'email')));

analyze public.game_logs;
