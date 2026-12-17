-- Bloquear membro (17/12/2026). App Store, regra 1.2: num app com conteúdo de usuários, a pessoa precisa poder bloquear quem a incomoda.
-- Quem bloqueia deixa de ver posts, comentários, recados, avisos e pedidos de amizade da outra pessoa, e a amizade entre os dois acaba.
-- Quem foi bloqueado não encontra mais o perfil, não manda recado nem pedido de amizade, e não comenta nem curte o que é de quem bloqueou.
-- O bloqueio vale nos dois sentidos para o que um vê do outro (private.blocked).

create table if not exists public.user_blocks (
  blocker uuid not null references auth.users(id) on delete cascade,
  blocked uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (blocker, blocked),
  check (blocker <> blocked)
);
alter table public.user_blocks enable row level security;   -- só pelas funções abaixo
create index if not exists user_blocks_blocked on public.user_blocks (blocked);

create or replace function private.blocked(a uuid, b uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select a is not null and b is not null and a <> b and exists (
    select 1 from public.user_blocks x
     where (x.blocker = a and x.blocked = b) or (x.blocker = b and x.blocked = a));
$$;

create or replace function public.block_user(p_handle text default null, p_user uuid default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare u uuid := auth.uid(); t uuid;
begin
  if u is null then raise exception 'authentication_required' using errcode = '42501'; end if;
  t := coalesce(p_user, (select user_id from public.profiles where lower(handle) = lower(btrim(p_handle)) limit 1));
  if t is null or not exists (select 1 from auth.users where id = t) then raise exception 'unknown profile'; end if;
  if t = u then raise exception 'self'; end if;
  insert into public.user_blocks (blocker, blocked) values (u, t) on conflict do nothing;
  delete from public.friendships where least(requester, addressee) = least(u, t) and greatest(requester, addressee) = greatest(u, t);
  delete from public.recados where owner = u and author = t and status = 'pending';
  delete from public.notifications where user_id = u and actor = t;
  return jsonb_build_object('ok', true);
end $$;
revoke all on function public.block_user(text, uuid) from public, anon;
grant execute on function public.block_user(text, uuid) to authenticated;

create or replace function public.unblock_user(p_user uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'authentication_required' using errcode = '42501'; end if;
  delete from public.user_blocks where blocker = auth.uid() and blocked = p_user;
  return jsonb_build_object('ok', true);
end $$;
revoke all on function public.unblock_user(uuid) from public, anon;
grant execute on function public.unblock_user(uuid) to authenticated;

create or replace function public.my_blocks()
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(coalesce(private.face(b.blocked), jsonb_build_object('name', null))
           || jsonb_build_object('uid', b.blocked, 'at', b.created_at) order by b.created_at desc), '[]'::jsonb)
    from public.user_blocks b where b.blocker = auth.uid();
$$;
revoke all on function public.my_blocks() from public, anon;
grant execute on function public.my_blocks() to authenticated;

-- comentários nos jogos (tabela com RLS direta)
alter policy "readers see comments" on public.game_notes
  using ((select private.can_read_game(game_notes.owner_id, game_notes.game_id)) and not (select private.blocked(game_notes.author, auth.uid())));
alter policy "readers add their own comments" on public.game_notes
  with check ((author = (select auth.uid())) and (select private.can_read_game(game_notes.owner_id, game_notes.game_id))
              and not (select private.blocked(game_notes.owner_id, auth.uid())));

-- as funções que já existiam, agora respeitando o bloqueio
CREATE OR REPLACE FUNCTION private.notify(p_user uuid, p_kind text, p_ref jsonb)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  insert into public.notifications
    (user_id, kind, actor, ref)
  select p_user, p_kind, auth.uid(), p_ref
   where p_user is not null
     and p_user <> auth.uid()
     and not private.blocked(p_user, auth.uid());
$function$;

CREATE OR REPLACE FUNCTION private.sees_post(p posts)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select not p.hidden and not private.blocked(p.author, auth.uid()) and (
    p.author = auth.uid()
    or private.are_friends(
         p.author, auth.uid())
    or (p.visibility = 'public'
        and auth.uid() is not null));
$function$;

CREATE OR REPLACE FUNCTION private.post_json(p posts)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select private.face(p.author)
    || jsonb_build_object(
      'id', p.id, 'author', p.author,
      'body', p.body,
      'card', p.card_id, 'foil', p.foil,
      'cards', coalesce(p.cards,
        case when p.card_id is not null
          then jsonb_build_array(
            jsonb_build_object(
              'id', p.card_id,
              'foil', p.foil)) end),
      'combo', p.combo,
      'deck', p.deck,
      'achievement', p.achievement,
      'visibility', p.visibility,
      'at', p.created_at,
      'mine', p.author = auth.uid(),
      'likes', (select count(*)
        from public.post_likes l
       where l.post_id = p.id),
      'liked', exists (select 1
        from public.post_likes l
       where l.post_id = p.id
         and l.user_id = auth.uid()),
      'comments_n', (select count(*)
        from public.post_comments c
       where c.post_id = p.id
         and not c.hidden
         and not c.deleted
         and not private.blocked(c.author, auth.uid())),
      'comments', coalesce((
        select jsonb_agg(x.j order by x.at)
          from (
          select c.created_at at,
                 private.comment_json(c) j
            from public.post_comments c
           where c.post_id = p.id
             and not c.hidden
             and not c.deleted
             and not private.blocked(c.author, auth.uid())
           order by c.created_at desc
           limit 3) x), '[]'::jsonb));
$function$;

CREATE OR REPLACE FUNCTION public.feed_posts(p_before timestamp with time zone DEFAULT NULL::timestamp with time zone, p_limit integer DEFAULT 20)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce(jsonb_agg(
           private.post_json(x)
           order by x.created_at desc),
         '[]'::jsonb)
    from (
    select p.* from public.posts p
     where not p.hidden
       and not private.blocked(p.author, auth.uid())
       and p.created_at < coalesce(
             p_before, now() + interval '1 h')
       and (p.author = auth.uid()
         or private.are_friends(
              p.author, auth.uid())
         or (p.visibility = 'public'
           and exists (
             select 1
               from public.community_members a
               join public.community_members b
                 on b.community_id
                    = a.community_id
              where a.user_id = p.author
                and b.user_id = auth.uid())))
     order by p.created_at desc
     limit least(greatest(
       coalesce(p_limit, 20), 1), 50)) x;
$function$;

CREATE OR REPLACE FUNCTION public.post_comments_all(p_post uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare p public.posts;
begin
  select * into p from public.posts
   where id = p_post;
  if p.id is null
     or not private.sees_post(p) then
    return null;
  end if;
  return coalesce((
    select jsonb_agg(
      private.comment_json(c)
      order by coalesce(t.created_at,
          c.created_at),
        c.reply_to is not null,
        c.created_at)
      from public.post_comments c
      left join public.post_comments t
        on t.id = c.reply_to
     where c.post_id = p.id
       and not c.hidden
       and not private.blocked(c.author, auth.uid())), '[]'::jsonb);
end $function$;

CREATE OR REPLACE FUNCTION public.comment_post(p_post uuid, p_body text, p_reply uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare p public.posts;
  t public.post_comments; cid uuid;
begin
  perform private.need_adult();
  select * into p from public.posts
   where id = p_post;
  if p.id is null
     or not private.sees_post(p) then
    raise exception 'not allowed'
      using errcode = '42501';
  end if;
  if p_reply is not null then
    select * into t
      from public.post_comments
     where id = p_reply
       and post_id = p.id
       and not hidden and not deleted;
    if t.id is null or private.blocked(t.author, auth.uid()) then
      raise exception 'bad_reply';
    end if;
  end if;
  if (select count(*)
        from public.post_comments
       where author = auth.uid()
         and created_at
           > now() - interval '1 day')
     >= 100 then
    raise exception 'too many comments';
  end if;
  insert into public.post_comments
    (post_id, author, body, reply_to,
     reply_user)
  values (p.id, auth.uid(),
    btrim(coalesce(p_body, '')),
    coalesce(t.reply_to, t.id),
    t.author)
  returning id into cid;
  if t.id is not null then
    perform private.notify(t.author,
      'reply', jsonb_build_object(
        'post', p.id, 'comment', cid));
  end if;
  if t.id is null
     or t.author is distinct from p.author
  then
    perform private.notify(p.author,
      'comment', jsonb_build_object(
        'post', p.id, 'comment', cid));
  end if;
  return private.post_json(p);
end $function$;

CREATE OR REPLACE FUNCTION public.like_comment(p_comment uuid, p_on boolean DEFAULT true)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare c public.post_comments;
  p public.posts;
begin
  if auth.uid() is null then
    raise exception 'authentication_required'
      using errcode = '42501';
  end if;
  select * into c from public.post_comments
   where id = p_comment;
  select * into p from public.posts
   where id = c.post_id;
  if c.id is null or c.hidden or c.deleted
     or private.blocked(c.author, auth.uid())
     or not private.sees_post(p) then
    raise exception 'not allowed'
      using errcode = '42501';
  end if;
  if coalesce(p_on, true) then
    insert into public.comment_likes
      (comment_id, user_id)
    values (c.id, auth.uid())
    on conflict do nothing;
    if found then
      perform private.notify(c.author,
        'comment_like', jsonb_build_object(
          'post', p.id, 'comment', c.id));
    end if;
  else
    delete from public.comment_likes
     where comment_id = c.id
       and user_id = auth.uid();
  end if;
end $function$;

CREATE OR REPLACE FUNCTION public.post_recado(p_handle text, p_body text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare t public.profiles; me public.profiles;
begin
  if auth.uid() is null then raise exception 'authentication_required' using errcode = '42501'; end if;
  select * into t from public.profiles where lower(handle) = lower(p_handle);
  select * into me from public.profiles where user_id = auth.uid();
  if t.user_id is null or t.user_id = auth.uid() then raise exception 'unknown profile'; end if;
  if not coalesce(me.adult, false) or not t.adult then raise exception 'adults_only'; end if;
  if private.blocked(auth.uid(), t.user_id) then raise exception 'blocked'; end if;
  if not private.are_friends(auth.uid(), t.user_id) then raise exception 'friends_only'; end if;
  if length(btrim(coalesce(p_body, ''))) not between 1 and 500 then raise exception 'bad recado'; end if;
  if (select count(*) from public.recados where author = auth.uid() and created_at > now() - interval '1 day') >= 20 then raise exception 'too many recados'; end if;
  insert into public.recados (owner, author, body) values (t.user_id, auth.uid(), btrim(p_body));
  return jsonb_build_object('ok', true, 'status', 'pending');
end $function$;

CREATE OR REPLACE FUNCTION public.my_recados()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'author', r.author, 'body', r.body, 'status', r.status, 'created_at', r.created_at,
           'author_name', a.display_name, 'author_handle', case when a.is_public and a.adult and not a.hidden_by_admin then a.handle end, 'author_avatar', a.avatar_card)
           order by (r.status = 'pending') desc, r.created_at desc), '[]'::jsonb)
    from public.recados r left join public.profiles a on a.user_id = r.author
   where r.owner = auth.uid() and not private.blocked(r.author, auth.uid()) $function$;

CREATE OR REPLACE FUNCTION public.request_friend(p_handle text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare t public.profiles;
begin
  if auth.uid() is null then raise exception 'authentication_required' using errcode = '42501'; end if;
  select * into t from public.profiles where lower(handle) = lower(p_handle) and is_public and adult and not hidden_by_admin and not is_mock;
  if t.user_id is null or t.user_id = auth.uid() or private.blocked(auth.uid(), t.user_id) then raise exception 'unknown profile'; end if;
  insert into public.friendships (requester, addressee) values (auth.uid(), t.user_id)
  on conflict ((least(requester, addressee)), (greatest(requester, addressee))) do nothing;
  return jsonb_build_object('ok', true);
end $function$;

CREATE OR REPLACE FUNCTION public.accept_invite(p_code text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare inviter public.profiles; f public.friendships;
begin
  if auth.uid() is null then raise exception 'authentication_required' using errcode = '42501'; end if;
  select * into inviter from public.profiles where invite_code = p_code and not is_mock;
  if inviter.user_id is null or private.blocked(inviter.user_id, auth.uid()) then return jsonb_build_object('ok', false, 'reason', 'unknown'); end if;
  if inviter.user_id = auth.uid() then return jsonb_build_object('ok', false, 'reason', 'self'); end if;
  insert into public.friendships (requester, addressee) values (inviter.user_id, auth.uid())
  on conflict ((least(requester, addressee)), (greatest(requester, addressee))) do nothing;
  select * into f from public.friendships where least(requester, addressee) = least(inviter.user_id, auth.uid()) and greatest(requester, addressee) = greatest(inviter.user_id, auth.uid());
  return jsonb_build_object('ok', true, 'name', inviter.display_name, 'requester', f.requester, 'status', f.status);
end $function$;

CREATE OR REPLACE FUNCTION public.community_view(p_slug text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  c public.communities; me_role text;
  members jsonb; n int; posts jsonb := null;
  week int; manage jsonb := null;
begin
  select * into c from public.communities
   where slug = p_slug and not hidden;
  if c.id is null then return null; end if;
  select role into me_role
    from public.community_members
   where community_id = c.id
     and user_id = auth.uid();
  select count(*) into n
    from public.community_members
   where community_id = c.id;
  select coalesce(jsonb_agg(
           private.face(m.user_id)
           || jsonb_build_object('role', m.role)
           order by case m.role
             when 'owner' then 0
             when 'admin' then 1 else 2 end,
             m.joined_at), '[]'::jsonb)
    into members
    from public.community_members m
    join public.profiles p
      on p.user_id = m.user_id
   where m.community_id = c.id
     and p.is_public and p.adult
     and not p.hidden_by_admin
     and not private.blocked(m.user_id, auth.uid());
  select count(*) into week
    from public.community_posts
   where community_id = c.id and not hidden
     and created_at > now() - interval '7 days';
  if me_role is not null or c.is_mock then
    select coalesce(jsonb_agg(y.x), '[]'::jsonb)
      into posts from (
      select coalesce(private.face(cp.author),
               jsonb_build_object('name', null))
             || jsonb_build_object(
               'id', cp.id, 'body', cp.body,
               'at', cp.created_at,
               'mine', cp.author = auth.uid(),
               'author', cp.author) x
        from public.community_posts cp
       where cp.community_id = c.id
         and not cp.hidden
         and not private.blocked(cp.author, auth.uid())
       order by cp.created_at desc
       limit 50) y;
  end if;
  if me_role in ('owner', 'admin') then
    select coalesce(jsonb_agg(
             jsonb_build_object(
               'uid', m.user_id,
               'name', p.display_name,
               'role', m.role,
               'adult',
                 coalesce(p.adult, false))
             order by case m.role
               when 'owner' then 0
               when 'admin' then 1 else 2 end,
               m.joined_at), '[]'::jsonb)
      into manage
      from public.community_members m
      left join public.profiles p
        on p.user_id = m.user_id
     where m.community_id = c.id;
  end if;
  return jsonb_build_object(
    'slug', c.slug, 'name', c.name,
    'kind', c.kind, 'city', c.city,
    'description', c.description,
    'avatar', c.avatar_card,
    'contact', c.contact,
    'mock', c.is_mock,
    'created_at', c.created_at,
    'member_n', n, 'members', members,
    'week_posts', week, 'posts', posts,
    'role', me_role,
    'can_join', me_role is null
      and auth.uid() is not null
      and private.is_adult(auth.uid())
      and not c.is_mock,
    'manage', manage);
end $function$;

CREATE OR REPLACE FUNCTION public.my_home()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare u uuid := auth.uid(); p public.profiles;
begin
  if u is null then return null; end if;
  select * into p from public.profiles where user_id = u;
  return jsonb_build_object(
    'profile', jsonb_build_object('handle', p.handle, 'is_public', coalesce(p.is_public, false), 'adult', coalesce(p.adult, false), 'avatar', p.avatar_card, 'motto', p.motto),
    'friend_requests', coalesce((select jsonb_agg(private.face(f.requester) order by f.created_at desc) from public.friendships f where f.addressee = u and f.status = 'pending' and not private.blocked(f.requester, u)), '[]'),
    'recados_waiting', (select count(*) from public.recados r where r.owner = u and r.status = 'pending' and not private.blocked(r.author, u)),
    'recados_new', coalesce((select jsonb_agg(y.x) from (select private.face(r.author) || jsonb_build_object('body', r.body, 'at', r.created_at) x
                      from public.recados r where r.owner = u and r.status = 'shown' and not private.blocked(r.author, u) and r.created_at > now() - interval '14 days' order by r.created_at desc limit 3) y), '[]'),
    'communities', coalesce((select jsonb_agg(jsonb_build_object('slug', c.slug, 'name', c.name, 'avatar', c.avatar_card, 'mock', c.is_mock) order by m.joined_at)
                      from public.community_members m join public.communities c on c.id = m.community_id where m.user_id = u and not c.hidden), '[]'),
    'community_posts', coalesce((select jsonb_agg(y.x) from (
        select coalesce(private.face(cp.author), jsonb_build_object('name', null)) || jsonb_build_object('body', cp.body, 'at', cp.created_at, 'community', c.name, 'slug', c.slug, 'mine', cp.author = u) x
          from public.community_posts cp join public.communities c on c.id = cp.community_id
          join public.community_members m on m.community_id = c.id and m.user_id = u
         where not cp.hidden and not c.hidden and not private.blocked(cp.author, u) order by cp.created_at desc limit 6) y), '[]'));
end $function$;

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
  if p.user_id is null or not p.is_public
     or not p.adult or p.hidden_by_admin then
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
     and o.is_public and o.adult
     and not o.hidden_by_admin
     and o.handle is not null
     and not private.blocked(o.user_id, auth.uid());
  select coalesce(jsonb_agg(x), '[]'::jsonb)
    into recs
    from (
      select jsonb_build_object(
               'id', r.id,
               'body', r.body,
               'at', r.created_at,
               'name', a.display_name,
               'handle', case
                 when a.is_public and a.adult
                  and not a.hidden_by_admin
                 then a.handle end,
               'avatar', case
                 when a.is_public and a.adult
                  and not a.hidden_by_admin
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

CREATE OR REPLACE FUNCTION public.my_notifications()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce(jsonb_agg(
    coalesce(private.face(n.actor),
      '{}'::jsonb)
    || jsonb_build_object(
      'id', n.id, 'kind', n.kind,
      'ref', n.ref
        || case when n.ref ? 'post' then
          jsonb_build_object('text', (
            select left(p.body, 80)
              from public.posts p
             where p.id
               = (n.ref->>'post')::uuid))
        when n.ref ? 'event' then
          jsonb_build_object('text', (
            select e.title
              from public.events e
             where e.id
               = (n.ref->>'event')::uuid),
            'slug', coalesce(n.ref->>'slug', (
            select c.slug
              from public.events e
              join public.communities c
                on c.id = e.community_id
             where e.id
               = (n.ref->>'event')::uuid)))
        else '{}'::jsonb end,
      'at', n.created_at,
      'unread', n.read_at is null)
    order by n.created_at desc),
    '[]'::jsonb)
    from (select * from public.notifications
           where user_id = auth.uid()
             and not private.blocked(actor, auth.uid())
           order by created_at desc
           limit 30) n;
$function$;
