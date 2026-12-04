#!/usr/bin/env bash
# Tests supabase/worlds_fantasy.sql (fantasy do Mundial 2026) on a scratch Postgres shaped like production.
#   PGHOST=/var/tmp/pgtest PGPORT=5544 PGUSER=postgres bash tools/worlds_fantasy_sql_test.sh
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DB=worlds_fantasy_test
P=(psql -X -q -At -v ON_ERROR_STOP=1 -d "$DB")
dropdb --if-exists "$DB" >/dev/null 2>&1 || true
createdb -T template0 "$DB"
trap 'dropdb --if-exists "$DB" >/dev/null 2>&1 || true' EXIT
for r in anon authenticated service_role; do psql -X -q -d "$DB" -c "do \$\$ begin create role $r nologin; exception when duplicate_object then null; end \$\$" >/dev/null; done
"${P[@]}" -f "$ROOT/tools/fixtures/prod_shape.2026-11-04.sql" >/dev/null
"${P[@]}" -c "alter default privileges in schema public grant execute on functions to anon, authenticated"
"${P[@]}" -f "$ROOT/supabase/worlds_fantasy.sql" >/dev/null
"${P[@]}" -f "$ROOT/supabase/worlds_fantasy.sql" >/dev/null   # safe to run again

A=aaaaaaaa-0000-4000-8000-000000000001; B=aaaaaaaa-0000-4000-8000-000000000002
"${P[@]}" -c "insert into auth.users (id, email) values ('$A','a@t.invalid'),('$B','b@t.invalid')"
ok()   { "${P[@]}" -c "set t.uid = '$1'; set role $2; $3" >/dev/null || { echo "FAIL (devia passar): $3"; exit 1; }; }
fail() { if "${P[@]}" -c "set t.uid = '$1'; set role $2; $3" >/dev/null 2>&1; then echo "FAIL (devia barrar): $3"; exit 1; fi; }
val()  { "${P[@]}" -c "set t.uid = '$1'; set role $2; $3" | tail -1; }
E=1294131
[ "$(val '' postgres "select count(*) from public.worlds_fantasy_costs where event_id='$E'")" = 38 ] || { echo "FAIL custos"; exit 1; }
# times abertos (fechamento no futuro) para testar escrita
"${P[@]}" -c "update public.worlds_fantasy_events set locks_at = now() + interval '1 day'"

fail "" anon "insert into public.worlds_fantasy_teams (event_id, team_name, handle, picks) values ('$E','x','x','{37302}')"
ok  $A authenticated "insert into public.worlds_fantasy_teams (event_id, team_name, handle, from_brazil, picks) values ('$E',' Time A ','ana',true,'{37302,41871,7566}')"
[ "$(val $A authenticated "select spent||'|'||team_name from public.my_worlds_fantasy_team('$E')")" = "65|Time A" ] || { echo "FAIL gasto/trim"; exit 1; }
fail $A authenticated "insert into public.worlds_fantasy_teams (event_id, team_name, handle, picks) values ('$E','dup','ana','{7566}')"        # 1 por pessoa
fail $B authenticated "insert into public.worlds_fantasy_teams (event_id, owner_id, team_name, handle, picks) values ('$E','$A','x','x','{7566}')"   # em nome de outro
fail $B authenticated "insert into public.worlds_fantasy_teams (event_id, team_name, handle, picks) values ('$E','x','x','{7566,7566}')"     # repetido
fail $B authenticated "insert into public.worlds_fantasy_teams (event_id, team_name, handle, picks) values ('$E','x','x','{999}')"           # fora do evento
fail $B authenticated "insert into public.worlds_fantasy_teams (event_id, team_name, handle, picks) values ('$E','x','x','{41871,37302,30812,38899,20329}')"  # 118 > 95
fail $B authenticated "insert into public.worlds_fantasy_teams (event_id, team_name, handle, picks) values ('$E','x','x','{242283,22772,265940,29739,41843,11933}')" # 6 escolhas
ok  $B authenticated "insert into public.worlds_fantasy_teams (event_id, team_name, handle, picks) values ('$E','Time B','bia','{242283,22772,265940,29739,41843}')"
# leitura pública sem dono
[ "$(val '' anon "select count(*) from public.worlds_fantasy_teams")" = 2 ] || { echo "FAIL leitura pública"; exit 1; }
fail "" anon "select owner_id from public.worlds_fantasy_teams"
fail $A authenticated "select owner_id from public.worlds_fantasy_teams"
fail "" anon "select * from public.my_worlds_fantasy_team('$E')"
# edição: só o dono; B não mexe no time de A
"${P[@]}" -c "set t.uid = '$B'; set role authenticated; update public.worlds_fantasy_teams set team_name='hack' where handle='ana'" >/dev/null
[ "$(val '' postgres "select team_name from public.worlds_fantasy_teams where handle='ana'")" = "Time A" ] || { echo "FAIL edição alheia"; exit 1; }
ok $A authenticated "update public.worlds_fantasy_teams set picks='{41871,37302}' where handle='ana'"
[ "$(val '' postgres "select spent from public.worlds_fantasy_teams where handle='ana'")" = 51 ] || { echo "FAIL recálculo"; exit 1; }
fail $A authenticated "update public.worlds_fantasy_teams set spent=0 where handle='ana'"
fail $A authenticated "update public.worlds_fantasy_teams set owner_id='$B' where handle='ana'"
# sem escrita em custos/eventos
fail $A authenticated "update public.worlds_fantasy_costs set cost=1"
fail $A authenticated "insert into public.worlds_fantasy_costs values ('$E','1',1)"
# depois do fechamento nada entra nem muda
"${P[@]}" -c "update public.worlds_fantasy_events set locks_at = now() - interval '1 minute'"
fail $A authenticated "update public.worlds_fantasy_teams set team_name='tarde' where handle='ana'"
# apagar o próprio time sempre pode (sai do ranking); o dos outros não
"${P[@]}" -c "set t.uid = '$B'; set role authenticated; delete from public.worlds_fantasy_teams where handle='ana'" >/dev/null
[ "$(val '' postgres "select count(*) from public.worlds_fantasy_teams")" = 2 ] || { echo "FAIL apagou time alheio"; exit 1; }
ok  $A authenticated "delete from public.worlds_fantasy_teams where handle='ana'"
[ "$(val '' postgres "select count(*) from public.worlds_fantasy_teams")" = 1 ] || { echo "FAIL apagar o próprio"; exit 1; }
# indicação do time no databorn
"${P[@]}" -f "$ROOT/supabase/worlds_fantasy_claims.sql" >/dev/null
"${P[@]}" -f "$ROOT/supabase/worlds_fantasy_claims.sql" >/dev/null
fail "" anon "insert into public.worlds_fantasy_claims (event_id, code) values ('$E','ABC123')"
fail $A authenticated "insert into public.worlds_fantasy_claims (event_id, code) values ('$E','abc')"
fail $A authenticated "insert into public.worlds_fantasy_claims (event_id, code) values ('999','ABC123')"
ok  $A authenticated "insert into public.worlds_fantasy_claims (event_id, code) values ('$E','ABC123')"
fail $A authenticated "insert into public.worlds_fantasy_claims (event_id, code) values ('$E','XYZ999')"   # um por pessoa
fail $B authenticated "insert into public.worlds_fantasy_claims (event_id, code) values ('$E','ABC123')"   # código já indicado
fail $B authenticated "insert into public.worlds_fantasy_claims (event_id, owner_id, code) values ('$E','$A','QQQ111')"
[ "$(val '' anon "select code from public.worlds_fantasy_claims")" = ABC123 ] || { echo "FAIL leitura claims"; exit 1; }
fail "" anon "select owner_id from public.worlds_fantasy_claims"
[ "$(val $A authenticated "select public.my_worlds_fantasy_claim('$E')")" = ABC123 ] || { echo "FAIL meu claim"; exit 1; }
"${P[@]}" -c "set t.uid = '$B'; set role authenticated; delete from public.worlds_fantasy_claims" >/dev/null
[ "$(val '' postgres "select count(*) from public.worlds_fantasy_claims")" = 1 ] || { echo "FAIL apagou claim alheio"; exit 1; }
ok  $A authenticated "delete from public.worlds_fantasy_claims where code='ABC123'"
"${P[@]}" -f "$ROOT/supabase/worlds_fantasy_rollback.sql" >/dev/null
echo "worlds_fantasy.sql: OK"
