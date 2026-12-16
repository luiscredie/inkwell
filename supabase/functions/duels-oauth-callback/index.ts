// duels-oauth-callback: where duels.ink sends the player back after "Conectar com duels.ink" (supabase/duels_connect.sql).
// Registered on duels.ink as the app's redirect URI. Deployed with verify_jwt off: duels.ink calls it without a Supabase
// session; it trusts only the one-time `state` that duels_connect_start saved for the signed-in player (15 minutes).
// It swaps the code for the token (client secret: Edge Function secret DUELS_CLIENT_SECRET, never in the browser),
// saves it like a pasted token, and sends the browser back to Inkwell with ?duels=ok | cancelado | erro.
// Supabase serves functions as text/plain, so the answer is always a redirect, never a page.
const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const CLIENT_ID = (Deno.env.get("DUELS_CLIENT_ID") || "dapp_f9a20784807bd38da7a93d78").trim();
const CLIENT_SECRET = (Deno.env.get("DUELS_CLIENT_SECRET") || "").trim();
const REDIRECT_URI = `${SUPABASE_URL}/functions/v1/duels-oauth-callback`;
const SITE = "https://inkwell.com.br";

const rpc = async (name: string, body: unknown) => {
  const r = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${name}`, {
    method: "POST",
    headers: { apikey: SERVICE, Authorization: `Bearer ${SERVICE}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!r.ok) throw new Error(`${name} ${r.status}`);
  return r.status === 204 ? null : r.json();
};

// the web goes back to Jogos; the iPhone app opened duels.ink in Safari, so Safari lands on a page that says
// "go back to the app" (site/duels-conectado/), and the app finds the connection when it comes back to the front
const back = (outcome: string, app: boolean) =>
  new Response(null, { status: 302, headers: { Location: `${SITE}/${app ? "duels-conectado" : "coach"}/?duels=${outcome}`, "Cache-Control": "no-store" } });

Deno.serve(async (req) => {
  const q = new URL(req.url).searchParams;
  const state = q.get("state") || "";
  if (!/^[0-9a-f]{48}$/.test(state)) return back("erro", false);
  let row: { user_id: string; verifier: string; app: boolean } | undefined;
  try { row = ((await rpc("duels_oauth_take", { p_state: state })) || [])[0]; } catch { return back("erro", false); }
  if (!row) return back("expirou", false);
  if (q.get("error")) return back("cancelado", row.app);            // the player said no on duels.ink
  const code = q.get("code") || "";
  if (!code || !CLIENT_SECRET) return back("erro", row.app);
  try {
    const r = await fetch("https://duels.ink/api/oauth/token", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ grant_type: "authorization_code", code, redirect_uri: REDIRECT_URI, code_verifier: row.verifier, client_id: CLIENT_ID, client_secret: CLIENT_SECRET }),
    });
    if (!r.ok) { console.error("token", r.status, (await r.text()).slice(0, 200)); return back("erro", row.app); }
    const t = await r.json();
    await rpc("duels_oauth_save", { p_user: row.user_id, p_token: t.access_token, p_expires_in: Math.floor(+t.expires_in || 0), p_name: String(t.user?.name || "").slice(0, 80) });
    return back("ok", row.app);
  } catch (e) {
    console.error("callback", String(e).slice(0, 200));
    return back("erro", row.app);
  }
});
