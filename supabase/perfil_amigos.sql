-- Perfil privado aparece para os amigos (17/12/2026, pedido do Luis).
-- Público: qualquer pessoa com o link. Privado: o dono e os amigos (amizade aceita). Os dois só para 18+, fora do que o admin escondeu
-- e de quem está bloqueado (supabase/user_blocks.sql). Antes, privado era só o dono.

create or replace function private.sees_profile(p public.profiles)
returns boolean language sql stable security definer set search_path = '' as $$
  select p.user_id is not null and p.adult and not p.hidden_by_admin
     and not private.blocked(p.user_id, auth.uid())
     and (p.is_public
          or (auth.uid() is not null and (p.user_id = auth.uid() or private.are_friends(p.user_id, auth.uid()))));
$$;

create or replace function private.face(u uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('name', p.display_name,
    'handle', case when private.sees_profile(p) then p.handle end,
    'avatar', case when private.sees_profile(p) then p.avatar_card end)
    from public.profiles p where p.user_id = u
$$;

create or replace function public.profile_cover(p_handle text)
returns text language sql stable security definer set search_path = '' as $$
  select p.cover_card from public.profiles p
   where lower(p.handle) = lower(p_handle) and private.sees_profile(p);
$$;

create or replace function public.profile_communities(p_handle text)
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('slug', c.slug, 'name', c.name, 'kind', c.kind, 'city', c.city, 'avatar', c.avatar_card, 'role', m.role) order by m.joined_at), '[]'::jsonb)
    from public.profiles p join public.community_members m on m.user_id = p.user_id join public.communities c on c.id = m.community_id
   where lower(p.handle) = lower(p_handle) and private.sees_profile(p) and not c.hidden
$$;

CREATE OR REPLACE FUNCTION public.public_profile(p_handle text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  p public.profiles;
  data jsonb;
  owned jsonb := '{}'::jsonb;
  deck jsonb; rec jsonb; trade jsonb;
  show jsonb := '[]'::jsonb;
  e jsonb;
  friends jsonb; friends_n int;
  recs jsonb; rel text := null;
  f public.friendships;
begin
  select * into p from public.profiles
   where lower(handle) = lower(p_handle);
  if p.user_id is null or not p.adult or p.hidden_by_admin then
    return null;
  end if;
  -- blocks (17/12): whoever was blocked no longer finds the profile; whoever blocked sees only who it is, to unblock
  if auth.uid() is not null and auth.uid() <> p.user_id then
    if exists (select 1 from public.user_blocks b where b.blocker = p.user_id and b.blocked = auth.uid()) then
      return null;
    end if;
    if exists (select 1 from public.user_blocks b where b.blocker = auth.uid() and b.blocked = p.user_id) then
      return jsonb_build_object('handle', p.handle, 'name', p.display_name, 'avatar', p.avatar_card,
        'relation', 'blocked', 'blocked', true, 'uid', p.user_id, 'can_recado', false);
    end if;
  end if;
  if not private.sees_profile(p) then   -- public: everyone; private: the owner and friends
    return null;
  end if;
  select ip.data into data
    from public.inkwell_profiles ip
   where ip.user_id = p.user_id
   order by (ip.profile = p.inkwell_profile)
            desc,
            jsonb_array_length(coalesce(
              case when jsonb_typeof(
                     ip.data->'decks') = 'array'
                then ip.data->'decks' end,
              '[]'::jsonb)) desc,
            ip.updated_at desc
   limit 1;
  if data is not null and jsonb_typeof(
       data->'collection') = 'object' then
    owned := data->'collection';
  end if;
  for e in
    select * from jsonb_array_elements(
      p.showcase)
  loop
    show := show || jsonb_build_array(
      jsonb_build_object(
        'id', e->>'id',
        'foil', coalesce(
          (e->>'foil')::boolean, false),
        'own', (e->>'k') = 'own'
          and coalesce((owned
            -> (e->>'id')
            ->> (case when e->>'foil' = 'true'
                   then 'f' else 'n' end)
            )::int, 0) > 0));
  end loop;
  if p.featured_deck is not null
     and data is not null
     and jsonb_typeof(data->'decks')
         = 'array' then
    select jsonb_build_object(
             'name', d->>'name',
             'format', d->>'format',
             'colors', d->'colors',
             'cards', d->'cards')
      into deck
      from jsonb_array_elements(
             data->'decks') d
     where d->>'id' = p.featured_deck
     limit 1;
  end if;
  if p.show_record then
    select jsonb_build_object(
             'w', count(*) filter (
               where g.summary->>'result'
                     = 'win'),
             'l', count(*) filter (
               where g.summary->>'result'
                     = 'loss'))
      into rec
      from public.game_logs g
     where g.user_id = p.user_id;
  end if;
  if p.show_trade then
    trade := jsonb_build_object(
      'want', coalesce((
        select jsonb_agg(k) from (
          select k from jsonb_object_keys(
            case when jsonb_typeof(
                   data->'wishlist') = 'object'
              then data->'wishlist'
              else '{}'::jsonb end) k
          limit 12) x), '[]'::jsonb)
        || coalesce((
          select jsonb_agg(
                   distinct l.card_id)
            from public.listings l
           where l.user_id = p.user_id
             and l.kind in ('buy', 'borrow')),
          '[]'::jsonb),
      'have', coalesce((
        select jsonb_agg(distinct l.card_id)
          from public.listings l
         where l.user_id = p.user_id
           and l.kind in ('sell', 'lend', 'trade')),
        '[]'::jsonb));
  end if;
  select count(*) into friends_n
    from public.friendships fr
   where fr.status = 'accepted'
     and p.user_id in
         (fr.requester, fr.addressee);
  select coalesce(jsonb_agg(
           jsonb_build_object(
             'name', o.display_name,
             'handle', o.handle,
             'avatar', o.avatar_card)
           order by fr.accepted_at
                    desc nulls last),
           '[]'::jsonb)
    into friends
    from public.friendships fr
    join public.profiles o
      on o.user_id = case
           when fr.requester = p.user_id
           then fr.addressee
           else fr.requester end
   where fr.status = 'accepted'
     and p.user_id in
         (fr.requester, fr.addressee)
     and private.sees_profile(o)
     and o.handle is not null;
  select coalesce(jsonb_agg(x), '[]'::jsonb)
    into recs
    from (
      select jsonb_build_object(
               'id', r.id,
               'body', r.body,
               'at', r.created_at,
               'name', a.display_name,
               'handle', case
                 when private.sees_profile(a)
                 then a.handle end,
               'avatar', case
                 when private.sees_profile(a)
                 then a.avatar_card end) x
        from public.recados r
        join public.profiles a
          on a.user_id = r.author
       where r.owner = p.user_id
         and r.status = 'shown'
         and not a.hidden_by_admin
         and not private.blocked(r.author, auth.uid())
       order by r.created_at desc
       limit 20) y;
  if auth.uid() is not null then
    if auth.uid() = p.user_id then
      rel := 'self';
    else
      select * into f
        from public.friendships
       where least(requester, addressee)
             = least(auth.uid(), p.user_id)
         and greatest(requester, addressee)
             = greatest(auth.uid(), p.user_id);
      rel := case
        when f.requester is null then 'none'
        when f.status = 'accepted'
          then 'friend'
        when f.requester = auth.uid()
          then 'asked'
        else 'asks_you' end;
    end if;
  end if;
  return jsonb_build_object(
    'handle', p.handle,
    'private', not p.is_public,
    'name', p.display_name,
    'bio', p.bio,
    'motto', p.motto,
    'avatar', p.avatar_card,
    'inks', to_jsonb(p.inks),
    'city', p.city,
    'showcase', show,
    'deck', deck,
    'public_decks', private.public_decks(data, p.featured_deck),
    'record', rec,
    'trade', trade,
    'mock', p.is_mock,
    'friends', friends,
    'friends_n', friends_n,
    'recados', recs,
    'relation', rel,
    'can_recado', rel = 'friend'
      and coalesce((
        select adult from public.profiles
         where user_id = auth.uid()),
        false));
end $function$;
