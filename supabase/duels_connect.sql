-- "Conectar com duels.ink" (16/12/2026): duels.ink's own connect flow (OAuth 2.0 authorization code + PKCE,
-- https://duels.ink/api-docs.md) instead of pasting a personal API token. The app is registered on duels.ink by Luis
-- (client_id below, not secret); the client secret lives only in the Edge Function secret DUELS_CLIENT_SECRET.
-- The token duels.ink gives (96 hex, Bearer, read only: profile, match_history:read, replays:read) is the same kind
-- the sync already uses, so it goes in private.duels_sync like a pasted one. It lasts up to 365 days, with no refresh:
-- the player connects again (one click on duels.ink). Run after duels_tokens.sql. Safe to run more than once.

alter table private.duels_sync add column if not exists token_kind text;            -- 'oauth' | 'personal' | null (old rows)
alter table private.duels_sync add column if not exists token_expires_at timestamptz;
alter table private.duels_sync add column if not exists duels_name text;            -- the duels.ink display name approved

-- one row per connect started: the PKCE verifier waits here (never in the browser) for the callback, 15 minutes at most
create table if not exists private.duels_oauth_states (
  state text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  verifier text not null,
  app boolean not null default false,
  created_at timestamptz not null default now()
);
alter table private.duels_oauth_states enable row level security;
create index if not exists duels_oauth_states_user on private.duels_oauth_states (user_id);

-- The page asks for the duels.ink address to open. The browser never sees the verifier.
create or replace function public.duels_connect_start(p_app boolean default false)
returns text
language plpgsql volatile security definer
set search_path = '' as $$
declare
  u uuid := auth.uid();
  v text; c text; s text;
begin
  if u is null then raise exception 'authentication_required' using errcode = '42501'; end if;
  delete from private.duels_oauth_states where created_at < now() - interval '15 minutes' or user_id = u;
  v := translate(rtrim(encode(extensions.gen_random_bytes(48), 'base64'), '='), '+/', '-_');      -- 64 characters
  c := translate(rtrim(encode(extensions.digest(v, 'sha256'), 'base64'), '='), '+/', '-_');       -- S256 challenge
  s := encode(extensions.gen_random_bytes(24), 'hex');
  insert into private.duels_oauth_states (state, user_id, verifier, app) values (s, u, v, coalesce(p_app, false));
  return 'https://duels.ink/oauth/authorize?response_type=code'
    || '&client_id=dapp_f9a20784807bd38da7a93d78'
    || '&redirect_uri=' || 'https%3A%2F%2Fsorefaetiaebmjploanp.supabase.co%2Ffunctions%2Fv1%2Fduels-oauth-callback'
    || '&scope=profile%20match_history%3Aread%20replays%3Aread'
    || '&expires_in_days=365'
    || '&state=' || s
    || '&code_challenge=' || c
    || '&code_challenge_method=S256';
end $$;
revoke all on function public.duels_connect_start(boolean) from public, anon;
grant execute on function public.duels_connect_start(boolean) to authenticated;

-- The callback (Edge Function, service role) takes the state back once: whose it is, the verifier, web or app.
create or replace function public.duels_oauth_take(p_state text)
returns table (user_id uuid, verifier text, app boolean)
language sql volatile security definer
set search_path = '' as $$
  delete from private.duels_oauth_states s
   where s.state = p_state and s.created_at > now() - interval '15 minutes'
  returning s.user_id, s.verifier, s.app;
$$;
revoke all on function public.duels_oauth_take(text) from public, anon, authenticated;
grant execute on function public.duels_oauth_take(text) to service_role;

-- ...and saves the token duels.ink gave, then syncs right away (as set_my_duels_token does).
create or replace function public.duels_oauth_save(p_user uuid, p_token text, p_expires_in integer, p_name text)
returns void
language plpgsql security definer
set search_path = '' as $$
begin
  if btrim(coalesce(p_token, '')) !~ '^[0-9a-fA-F]{96}$' then raise exception 'bad token' using errcode = '22023'; end if;
  insert into private.duels_sync (user_id, token, enabled, token_kind, token_expires_at, duels_name)
  values (p_user, btrim(p_token), true, 'oauth',
          case when p_expires_in > 0 then now() + make_interval(secs => p_expires_in) end, left(p_name, 80))
  on conflict (user_id) do update
    set token = excluded.token, enabled = true, token_kind = 'oauth',
        token_expires_at = excluded.token_expires_at, duels_name = excluded.duels_name,
        last_run_at = null, last_result = null;
  perform private.run_duels_sync(p_user);
end $$;
revoke all on function public.duels_oauth_save(uuid, text, integer, text) from public, anon, authenticated;
grant execute on function public.duels_oauth_save(uuid, text, integer, text) to service_role;

-- a pasted token is a personal one (the old way, kept as an alternative): same as duels_tokens.sql, plus the kind
create or replace function public.set_my_duels_token(p_token text)
returns void
language plpgsql security definer
set search_path = '' as $$
declare
  u uuid := auth.uid();
  t text := btrim(coalesce(p_token, ''));
begin
  if u is null then raise exception 'authentication_required' using errcode = '42501'; end if;
  if t !~ '^[0-9a-fA-F]{96}$' then raise exception 'bad token' using errcode = '22023'; end if;
  insert into private.duels_sync (user_id, token, enabled, token_kind, token_expires_at, duels_name)
  values (u, t, true, 'personal', null, null)
  on conflict (user_id) do update
    set token = excluded.token, enabled = true, token_kind = 'personal', token_expires_at = null, duels_name = null,
        last_run_at = null, last_result = null;
  perform private.run_duels_sync(u);
end $$;
revoke all on function public.set_my_duels_token(text) from public, anon;
grant execute on function public.set_my_duels_token(text) to authenticated;

-- what the page shows about the connection (no token): how it was made, until when, which duels.ink account
create or replace function public.my_duels_link()
returns jsonb
language sql stable security definer
set search_path = '' as $$
  select jsonb_build_object('kind', s.token_kind, 'expires_at', s.token_expires_at, 'name', s.duels_name)
    from private.duels_sync s where s.user_id = auth.uid();
$$;
revoke all on function public.my_duels_link() from public, anon;
grant execute on function public.my_duels_link() to authenticated;
