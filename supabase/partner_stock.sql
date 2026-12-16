-- Estoque de lojas parceiras (16/12/2026), a primeira é a Tuzzy: quantidade por carta, sem preço.
-- A loja sobe a planilha em /loja/ (só quem gerencia a loja, ou um admin do Inkwell); o site mostra
-- "Tem na Tuzzy" acima de Liga Lorcana e TCGplayer nas cartas que faltam no deck, na carta da coleção e na
-- lista de desejos. Estoque mais velho que stale_days some sozinho, para não prometer carta que acabou.
-- Seguro rodar mais de uma vez.

create table if not exists public.partner_stores (
  slug text primary key check (slug ~ '^[a-z0-9-]{2,30}$'),
  name text not null,
  site_url text check (site_url is null or site_url ~ '^https://'),
  card_url text check (card_url is null or card_url ~ '^https://'),   -- padrão do link da carta: {name} {set} {num} {id}
  active boolean not null default true,
  stale_days integer not null default 14 check (stale_days between 1 and 90),
  stock_updated_at timestamptz,
  stock_count integer not null default 0
);
alter table public.partner_stores enable row level security;   -- leitura só pelas funções abaixo

create table if not exists private.partner_store_managers (
  store text not null references public.partner_stores(slug) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  primary key (store, user_id)
);
alter table private.partner_store_managers enable row level security;

create table if not exists public.partner_stock (
  store text not null references public.partner_stores(slug) on delete cascade,
  card_id text not null check (length(card_id) between 2 and 20),
  foil boolean not null default false,
  qty integer not null check (qty between 1 and 9999),
  url text check (url is null or (url ~ '^https://' and length(url) <= 500)),
  primary key (store, card_id, foil)
);
alter table public.partner_stock enable row level security;

insert into public.partner_stores (slug, name) values ('tuzzy', 'Tuzzy Cards') on conflict (slug) do nothing;

create or replace function private.manages_store(p_store text)
returns boolean language sql stable security definer set search_path = '' as $$
  select auth.uid() is not null and (private.is_admin()
    or exists (select 1 from private.partner_store_managers m where m.store = p_store and m.user_id = auth.uid()));
$$;

-- O que o site mostra (qualquer visitante): lojas ativas, com estoque recente e algum link para onde levar.
-- items: [card_id, foil 0/1, qty, url|null]
create or replace function public.partner_stock()
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
      'slug', s.slug, 'name', s.name, 'site_url', s.site_url, 'card_url', s.card_url, 'updated_at', s.stock_updated_at,
      'items', (select coalesce(jsonb_agg(jsonb_build_array(k.card_id, case when k.foil then 1 else 0 end, k.qty, k.url)), '[]'::jsonb)
                  from public.partner_stock k where k.store = s.slug))), '[]'::jsonb)
    from public.partner_stores s
   where s.active and s.stock_updated_at > now() - make_interval(days => s.stale_days) and s.stock_count > 0;
$$;
grant execute on function public.partner_stock() to anon, authenticated;

-- As lojas que eu gerencio (a página /loja/).
create or replace function public.my_partner_stores()
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('slug', s.slug, 'name', s.name, 'site_url', s.site_url, 'card_url', s.card_url,
      'active', s.active, 'stale_days', s.stale_days, 'updated_at', s.stock_updated_at, 'count', s.stock_count,
      'managers', (select coalesce(jsonb_agg(u.email order by u.email), '[]'::jsonb) from private.partner_store_managers m join auth.users u on u.id = m.user_id where m.store = s.slug))
      order by s.name), '[]'::jsonb)
    from public.partner_stores s where private.manages_store(s.slug);
$$;
revoke all on function public.my_partner_stores() from public, anon;
grant execute on function public.my_partner_stores() to authenticated;

-- Troca o estoque inteiro da loja pelo da planilha. p_items: [{card_id, foil, qty, url}]
create or replace function public.partner_stock_replace(p_store text, p_items jsonb)
returns integer language plpgsql security definer set search_path = '' as $$
declare n integer;
begin
  if not private.manages_store(p_store) then raise exception 'not a manager of this store' using errcode = '42501'; end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) > 20000 then raise exception 'bad items' using errcode = '22023'; end if;
  delete from public.partner_stock where store = p_store;
  insert into public.partner_stock (store, card_id, foil, qty, url)
  select p_store, x.card_id, coalesce(x.foil, false), least(sum(x.qty), 9999)::int,
         max(case when x.url ~ '^https://' and length(x.url) <= 500 then x.url end)
    from jsonb_to_recordset(p_items) as x(card_id text, foil boolean, qty integer, url text)
   where x.card_id ~ '^[A-Za-z0-9]{1,8}(-[A-Za-z0-9]{1,8}){1,3}$' and x.qty > 0
   group by x.card_id, coalesce(x.foil, false);
  get diagnostics n = row_count;
  update public.partner_stores set stock_updated_at = now(), stock_count = n where slug = p_store;
  return n;
end $$;
revoke all on function public.partner_stock_replace(text, jsonb) from public, anon;
grant execute on function public.partner_stock_replace(text, jsonb) to authenticated;

-- Dados da loja: site, padrão do link da carta, se aparece no Inkwell, validade do estoque.
create or replace function public.partner_store_settings(p_store text, p_site_url text, p_card_url text, p_active boolean, p_stale_days integer)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not private.manages_store(p_store) then raise exception 'not a manager of this store' using errcode = '42501'; end if;
  update public.partner_stores set site_url = nullif(btrim(p_site_url), ''), card_url = nullif(btrim(p_card_url), ''),
         active = coalesce(p_active, active), stale_days = coalesce(p_stale_days, stale_days)
   where slug = p_store;
end $$;
revoke all on function public.partner_store_settings(text, text, text, boolean, integer) from public, anon;
grant execute on function public.partner_store_settings(text, text, text, boolean, integer) to authenticated;

-- Quem gerencia a loja: um gerente (ou admin) adiciona ou tira pelo e-mail da conta Inkwell.
create or replace function public.partner_store_manager(p_store text, p_email text, p_add boolean)
returns text language plpgsql security definer set search_path = '' as $$
declare u uuid;
begin
  if not private.manages_store(p_store) then raise exception 'not a manager of this store' using errcode = '42501'; end if;
  select id into u from auth.users where lower(email) = lower(btrim(p_email));
  if u is null then return 'no_account'; end if;
  if p_add then insert into private.partner_store_managers values (p_store, u) on conflict do nothing;
  else delete from private.partner_store_managers where store = p_store and user_id = u; end if;
  return 'ok';
end $$;
revoke all on function public.partner_store_manager(text, text, boolean) from public, anon;
grant execute on function public.partner_store_manager(text, text, boolean) to authenticated;
