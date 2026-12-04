drop function if exists public.my_worlds_fantasy_claim(text);
drop table if exists public.worlds_fantasy_claims;
-- Desfaz supabase/worlds_fantasy.sql (apaga os times do fantasy do Mundial).
drop function if exists public.my_worlds_fantasy_team(text);
drop table if exists public.worlds_fantasy_teams;
drop table if exists public.worlds_fantasy_costs;
drop table if exists public.worlds_fantasy_events;
drop function if exists private.worlds_fantasy_check();
