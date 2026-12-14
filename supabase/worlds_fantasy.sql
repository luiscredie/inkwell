-- Fantasy do Mundial 2026 (site/worlds-2026, aba Fantasy). Uma tabela por evento, sem mexer em nada que já existe.
--   worlds_fantasy_events  regras do evento (teto, número de escolhas, horário em que os times fecham)
--   worlds_fantasy_costs   custo de cada jogador (copiado do Fantasy Lorcana do databorn.ink; fonte no site)
--   worlds_fantasy_teams   um time por pessoa logada por evento. Ranking público: nome do time, apelido, escolhas,
--                          "sou do Brasil" (declarado pela pessoa) e horário. Nenhum e-mail ou id de usuário sai na leitura.
-- A pontuação é calculada na página, a partir dos resultados oficiais do Play Hub; o banco só guarda os times.
-- Rollback: worlds_fantasy_rollback.sql.

create schema if not exists private;

create table if not exists public.worlds_fantasy_events (
  event_id text primary key,
  budget int not null check (budget between 1 and 500),
  slots int not null check (slots between 1 and 10),
  locks_at timestamptz not null,
  source_url text not null
);
create table if not exists public.worlds_fantasy_costs (
  event_id text not null references public.worlds_fantasy_events(event_id) on delete cascade,
  player_id text not null,
  cost int not null check (cost between 1 and 100),
  primary key (event_id, player_id)
);
create table if not exists public.worlds_fantasy_teams (
  id uuid primary key default gen_random_uuid(),
  event_id text not null references public.worlds_fantasy_events(event_id) on delete cascade,
  owner_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  team_name text not null check (length(trim(team_name)) between 1 and 40),
  handle text not null check (length(trim(handle)) between 1 and 30),
  from_brazil boolean not null default false,
  picks text[] not null check (cardinality(picks) between 1 and 10),
  spent int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (event_id, owner_id)
);

-- Regras checadas no banco: time só entra ou muda antes do horário de fechamento, sem jogador repetido, só jogadores
-- com custo, no máximo "slots" escolhas e gasto até o teto. Dono, evento e data de criação não mudam numa edição.
create or replace function private.worlds_fantasy_check()
returns trigger language plpgsql security definer set search_path = '' as $$
declare ev public.worlds_fantasy_events; n int; total int;
begin
  if tg_op = 'UPDATE' then
    new.owner_id := old.owner_id; new.event_id := old.event_id; new.created_at := old.created_at;
  else
    new.created_at := now();
  end if;
  select * into ev from public.worlds_fantasy_events where event_id = new.event_id;
  if not found then raise exception 'evento sem fantasy' using errcode = '22023'; end if;
  if now() >= ev.locks_at then raise exception 'os times já fecharam' using errcode = '22023'; end if;
  if cardinality(new.picks) > ev.slots then raise exception 'escolhas demais' using errcode = '22023'; end if;
  if (select count(distinct x) from unnest(new.picks) x) <> cardinality(new.picks) then
    raise exception 'jogador repetido' using errcode = '22023'; end if;
  select count(*), coalesce(sum(c.cost), 0) into n, total
    from public.worlds_fantasy_costs c where c.event_id = new.event_id and c.player_id = any (new.picks);
  if n <> cardinality(new.picks) then raise exception 'jogador fora do evento' using errcode = '22023'; end if;
  if total > ev.budget then raise exception 'acima do teto' using errcode = '22023'; end if;
  new.spent := total; new.updated_at := now();
  new.team_name := trim(new.team_name); new.handle := trim(new.handle);
  return new;
end $$;
revoke all on function private.worlds_fantasy_check() from public, anon, authenticated;

drop trigger if exists worlds_fantasy_check on public.worlds_fantasy_teams;
create trigger worlds_fantasy_check before insert or update on public.worlds_fantasy_teams
  for each row execute function private.worlds_fantasy_check();

alter table public.worlds_fantasy_events enable row level security;
alter table public.worlds_fantasy_costs enable row level security;
alter table public.worlds_fantasy_teams enable row level security;

drop policy if exists "anyone reads fantasy events" on public.worlds_fantasy_events;
create policy "anyone reads fantasy events" on public.worlds_fantasy_events for select using (true);
drop policy if exists "anyone reads fantasy costs" on public.worlds_fantasy_costs;
create policy "anyone reads fantasy costs" on public.worlds_fantasy_costs for select using (true);
drop policy if exists "anyone reads fantasy teams" on public.worlds_fantasy_teams;
create policy "anyone reads fantasy teams" on public.worlds_fantasy_teams for select using (true);
drop policy if exists "owners add their team" on public.worlds_fantasy_teams;
create policy "owners add their team" on public.worlds_fantasy_teams for insert to authenticated
  with check ((select auth.uid()) = owner_id);
drop policy if exists "owners change their team" on public.worlds_fantasy_teams;
create policy "owners change their team" on public.worlds_fantasy_teams for update to authenticated
  using ((select auth.uid()) = owner_id) with check ((select auth.uid()) = owner_id);
drop policy if exists "owners remove their team" on public.worlds_fantasy_teams;
create policy "owners remove their team" on public.worlds_fantasy_teams for delete to authenticated
  using ((select auth.uid()) = owner_id);

revoke all on public.worlds_fantasy_events, public.worlds_fantasy_costs, public.worlds_fantasy_teams from anon, authenticated;
grant select on public.worlds_fantasy_events, public.worlds_fantasy_costs to anon, authenticated;
-- Leitura pública sem owner_id (quem é o dono não aparece); escrita só nas colunas que a pessoa escolhe.
grant select (id, event_id, team_name, handle, from_brazil, picks, spent, created_at, updated_at) on public.worlds_fantasy_teams to anon, authenticated;
grant insert (event_id, team_name, handle, from_brazil, picks) on public.worlds_fantasy_teams to authenticated;
grant update (team_name, handle, from_brazil, picks) on public.worlds_fantasy_teams to authenticated;
grant delete on public.worlds_fantasy_teams to authenticated;

-- O meu time (a leitura pública não mostra o dono, então a página pergunta por aqui).
create or replace function public.my_worlds_fantasy_team(p_event text)
returns table (id uuid, team_name text, handle text, from_brazil boolean, picks text[], spent int, created_at timestamptz, updated_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select t.id, t.team_name, t.handle, t.from_brazil, t.picks, t.spent, t.created_at, t.updated_at
    from public.worlds_fantasy_teams t where t.event_id = p_event and t.owner_id = (select auth.uid());
$$;
revoke all on function public.my_worlds_fantasy_team(text) from public, anon;
grant execute on function public.my_worlds_fantasy_team(text) to authenticated;

-- Dados do Mundial 2026 (gerado de tools/worlds-2026/fantasy.json; o teste confere que batem).
insert into public.worlds_fantasy_events (event_id, budget, slots, locks_at, source_url) values
  ('1294131', 95, 5, '2026-12-05T18:00:00Z', 'https://databorn.ink/fantasy/index.html?e=1294131')
  on conflict (event_id) do update set budget = excluded.budget, slots = excluded.slots, locks_at = excluded.locks_at, source_url = excluded.source_url;
insert into public.worlds_fantasy_costs (event_id, player_id, cost) values
  ('1294131', '41871', 26),
  ('1294131', '37302', 25),
  ('1294131', '30812', 23),
  ('1294131', '38899', 22),
  ('1294131', '20329', 22),
  ('1294131', '42681', 21),
  ('1294131', '42490', 20),
  ('1294131', '30715', 20),
  ('1294131', '7337', 20),
  ('1294131', '29320', 19),
  ('1294131', '8999', 19),
  ('1294131', '227959', 18),
  ('1294131', '7644', 18),
  ('1294131', '8730', 18),
  ('1294131', '29008', 17),
  ('1294131', '603373', 16),
  ('1294131', '31078', 16),
  ('1294131', '603406', 16),
  ('1294131', '595851', 16),
  ('1294131', '603407', 16),
  ('1294131', '41853', 16),
  ('1294131', '242285', 15),
  ('1294131', '15193', 15),
  ('1294131', '18546', 15),
  ('1294131', '20766', 15),
  ('1294131', '7157', 15),
  ('1294131', '41528', 14),
  ('1294131', '74838', 14),
  ('1294131', '7566', 14),
  ('1294131', '6809', 14),
  ('1294131', '23822', 14),
  ('1294131', '11933', 13),
  ('1294131', '41843', 13),
  ('1294131', '29739', 13),
  ('1294131', '265940', 13),
  ('1294131', '22772', 13),
  ('1294131', '242283', 13),
  ('1294131', '39634', 18)
  on conflict (event_id, player_id) do update set cost = excluded.cost;
