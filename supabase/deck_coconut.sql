-- Decks: a third format, "coconut" (Format Coconut, beta), and the deck's `leader` (id in site/data/coconut.json).
-- Changes only two checks inside public.save_deck; everything else in the function stays as it is in production.
-- Existing decks are not touched. Run again: it stops without changing anything. Undo: supabase/deck_coconut_rollback.sql
do $mig$
declare f text := pg_get_functiondef('public.save_deck(text,jsonb)'::regprocedure); g text;
begin
  if f like '%''coconut''%' then raise notice 'already applied'; return; end if;
  g := replace(f, $a$not in ('core', 'infinity') then$a$, $b$not in ('core', 'infinity', 'coconut') then$b$);
  if g = f then raise exception 'save_deck: format check not found'; end if; f := g;
  g := replace(f, $a$'targetCopies','portfolioPriority','meta','public')) then$a$, $b$'targetCopies','portfolioPriority','meta','public','leader')) then$b$);
  if g = f then raise exception 'save_deck: field list not found'; end if; f := g;
  g := replace(f, $a$  if p_deck ? 'public' and$a$, $b$  if p_deck ? 'leader' and jsonb_typeof(p_deck->'leader') <> 'null'
     and (jsonb_typeof(p_deck->'leader') <> 'string' or p_deck->>'leader' !~ '^[a-z0-9-]{1,60}$') then
    raise exception 'bad leader';
  end if;
  if p_deck ? 'public' and$b$);
  if g = f then raise exception 'save_deck: public check not found'; end if;
  execute g;
end $mig$;
