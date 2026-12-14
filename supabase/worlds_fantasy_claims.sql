-- Brasileiros no Fantasy Lorcana do databorn.ink (aba Fantasy de site/worlds-2026).
-- O databorn não mostra o país de ninguém. Quem é do Brasil entra no Inkwell e indica o próprio time de lá
-- (código de 6 letras/números que o databorn mostra). Um código por pessoa por evento; um dono por código.
-- Leitura pública só do código e da data, sem o dono. Rollback: drop table public.worlds_fantasy_claims;
create table if not exists public.worlds_fantasy_claims (
  event_id text not null,
  code text not null check (code ~ '^[A-Z0-9]{6}$'),
  owner_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (event_id, code),
  unique (event_id, owner_id)
);
alter table public.worlds_fantasy_claims enable row level security;
drop policy if exists "anyone reads claims" on public.worlds_fantasy_claims;
create policy "anyone reads claims" on public.worlds_fantasy_claims for select using (true);
drop policy if exists "owners add their claim" on public.worlds_fantasy_claims;
create policy "owners add their claim" on public.worlds_fantasy_claims for insert to authenticated
  with check ((select auth.uid()) = owner_id and event_id = '1294131');
drop policy if exists "owners remove their claim" on public.worlds_fantasy_claims;
create policy "owners remove their claim" on public.worlds_fantasy_claims for delete to authenticated
  using ((select auth.uid()) = owner_id);
revoke all on public.worlds_fantasy_claims from anon, authenticated;
grant select (event_id, code, created_at) on public.worlds_fantasy_claims to anon, authenticated;
grant insert (event_id, code) on public.worlds_fantasy_claims to authenticated;
grant delete on public.worlds_fantasy_claims to authenticated;

create or replace function public.my_worlds_fantasy_claim(p_event text)
returns text language sql stable security definer set search_path = '' as $$
  select c.code from public.worlds_fantasy_claims c where c.event_id = p_event and c.owner_id = (select auth.uid());
$$;
revoke all on function public.my_worlds_fantasy_claim(text) from public, anon;
grant execute on function public.my_worlds_fantasy_claim(text) to authenticated;
