-- The Inkkeeper's comment on a game (public.game_notes) is a notice for the player: the bell and, with notices
-- on, the phone (push.sql). Only the Inkkeeper account sends it; comments by other people stay as they were.
-- It comments several games in a row, so while the player has not read the last notice and it is under an hour
-- old, the next comment only raises its count (ref.n): one push per session, not one per game.
-- Run after coach_review.sql, social.sql and user_blocks.sql (safe to run again).
-- Rollback: drop trigger if exists game_notes_notice on public.game_notes;
--           drop function if exists private.game_note_notice();
create or replace function private.game_note_notice()
returns trigger
language plpgsql security definer
set search_path = '' as $$
begin
  if new.owner_id = new.author
     or private.blocked(new.owner_id, new.author)
     or not exists (
       select 1 from auth.users u
        where u.id = new.author
          and u.email = 'inkkeeper@inkwell.com.br') then
    return new;
  end if;
  perform pg_advisory_xact_lock(
    hashtextextended('game_note:' || new.owner_id::text, 0));
  update public.notifications n
     set ref = n.ref || jsonb_build_object(
       'n', (n.ref->>'n')::int + 1)
   where n.id = (
     select x.id from public.notifications x
      where x.user_id = new.owner_id
        and x.actor = new.author
        and x.kind = 'game_note'
        and x.read_at is null
        and x.created_at > now() - interval '1 hour'
      order by x.created_at desc limit 1);
  if not found then
    insert into public.notifications
      (user_id, kind, actor, ref)
    values (new.owner_id, 'game_note', new.author,
      jsonb_build_object(
        'game', new.game_id, 'n', 1,
        'text', left(new.body, 80)));
  end if;
  return new;
end $$;
revoke all on function private.game_note_notice()
  from public, anon, authenticated;

drop trigger if exists game_notes_notice
  on public.game_notes;
create trigger game_notes_notice
  after insert on public.game_notes
  for each row
  execute function private.game_note_notice();
