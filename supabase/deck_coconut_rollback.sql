-- Undo of supabase/deck_coconut.sql. Decks already saved as Coconut stay stored; they can no longer be saved again.
do $mig$
declare f text := pg_get_functiondef('public.save_deck(text,jsonb)'::regprocedure);
begin
  f := replace(f, $a$'infinity', 'coconut') then$a$, $b$'infinity') then$b$);
  f := replace(f, $a$'public','leader')) then$a$, $b$'public')) then$b$);
  f := regexp_replace(f, $a$  if p_deck \? 'leader'.*?raise exception 'bad leader';\s*end if;\n$a$, '');
  execute f;
end $mig$;
