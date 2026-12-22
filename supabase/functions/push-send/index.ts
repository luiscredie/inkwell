// push-send: sends one Inkwell notice to the devices where its person turned push on.
// Called by the notifications_push trigger (supabase/push.sql) with { id } and the x-push-key header.
// It reads what to send through push_payload(id, key) — the key lives in the vault — and drops devices
// the push service says are gone (404/410).
// VAPID: the public key is below and in src/site/shell.js; the private one comes from the vault with the payload.
// iPhone app (supabase/push_apns.sql): the payload's "apns" tokens go to Apple (APNs) with a token-based key kept in
// the secrets APNS_KEY_ID, APNS_TEAM_ID and APNS_PRIVATE_KEY (the .p8 contents); tokens Apple calls gone are dropped.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import webpush from "npm:web-push@3.6.7";
import { importPKCS8, SignJWT } from "npm:jose@5.9.6";

const URL_ = Deno.env.get("SUPABASE_URL")!;
const KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;   // these RPCs are granted to service_role only (hardening.sql)
// the site address; set the SITE_URL secret when the domain changes
const SITE = (Deno.env.get("SITE_URL") || "https://luiscredie.github.io/inkwell/").replace(/\/*$/, "/");
const VAPID_PUBLIC = "BLvoLCTQgS3n-1MGGoQXBZ3OO50n_-mWuhLqRbWFVK38DvLNVEK3IOO_CCSMxDkq2AoRCiInC9R4mrEM23pWQdk";

type Json = Record<string, any>;

// APNs: one signed token, reused for up to 50 minutes (Apple wants it renewed within an hour, at most every 20 min)
const APNS_TOPIC = Deno.env.get("APNS_TOPIC") || "br.com.inkwell.app";
const APNS_HOST = Deno.env.get("APNS_HOST") || "https://api.push.apple.com";   // TestFlight and App Store use production
let apnsJwt = { tok: "", at: 0 };
async function apnsToken() {
  const kid = Deno.env.get("APNS_KEY_ID"), iss = Deno.env.get("APNS_TEAM_ID"), pem = Deno.env.get("APNS_PRIVATE_KEY");
  if (!kid || !iss || !pem) return "";
  if (apnsJwt.tok && Date.now() - apnsJwt.at < 50 * 60_000) return apnsJwt.tok;
  const body = pem.replace(/\\n/g, "\n").replace(/-----[A-Z ]+-----/g, "").replace(/[^A-Za-z0-9+/=]/g, "");
  const key = await importPKCS8(`-----BEGIN PRIVATE KEY-----\n${body.match(/.{1,64}/g)!.join("\n")}\n-----END PRIVATE KEY-----`, "ES256");
  apnsJwt = { tok: await new SignJWT({}).setProtectedHeader({ alg: "ES256", kid }).setIssuer(iss).setIssuedAt().sign(key), at: Date.now() };
  return apnsJwt.tok;
}
async function apnsSend(token: string, m: Json, id: string) {
  const jwt = await apnsToken();
  if (!jwt) throw Object.assign(new Error("no APNs key"), { status: 0 });
  const r = await fetch(`${APNS_HOST}/3/device/${token}`, {
    method: "POST",
    headers: { authorization: `bearer ${jwt}`, "apns-topic": APNS_TOPIC, "apns-push-type": "alert", "apns-priority": "10",
      "apns-expiration": String(Math.floor(Date.now() / 1000) + 24 * 3600), "apns-collapse-id": `iw-${id}`.slice(0, 64), "content-type": "application/json" },
    body: JSON.stringify({ aps: { alert: { title: m.title, body: m.body }, sound: "default" }, url: m.url }),
  });
  if (r.ok) return;
  const why = (await r.json().catch(() => ({})))?.reason || "";
  throw Object.assign(new Error(`APNs ${r.status} ${why}`), { status: r.status, reason: why });
}
const rpc = async (name: string, body: Json) => {
  const r = await fetch(`${URL_}/rest/v1/rpc/${name}`, { method: "POST", headers: { apikey: KEY, Authorization: `Bearer ${KEY}`, "Content-Type": "application/json" }, body: JSON.stringify(body) });
  if (!r.ok) throw new Error(`${name} ${r.status}`);
  return r.status === 204 ? null : r.json();
};

const SAYS: Record<string, string> = {
  like: "curtiu seu post", comment: "comentou no seu post", reply: "respondeu seu comentário", rsvp: "vai na sua mesa", event: "marcou uma mesa",
  community_invite: "convidou você para uma comunidade", join_request: "pediu para entrar na comunidade", join_accepted: "aceitou seu pedido",
  share_accepted: "aceitou dividir a sua coleção", loan_request: "pediu cartas emprestadas", loan_offer: "quer emprestar cartas para você",
  trade_proposal: "propôs uma troca", game_note: "comentou sua partida",
};
function message(p: Json) {
  const ref = p.ref || {}, text = p.text ? String(p.text).slice(0, 120) : "";
  let url = SITE + "feed/";
  if (ref.post) url = `${SITE}feed/#post-${encodeURIComponent(ref.post)}`;
  else if (p.kind === "game_note") url = `${SITE}coach/${ref.game ? `?game=${encodeURIComponent(ref.game)}` : ""}`;
  else if (ref.rph || /^event_near/.test(p.kind)) url = `${SITE}eventos/`;
  else if (/^loan_/.test(p.kind)) url = `${SITE}trades/`;
  else if (p.kind === "trade_proposal") url = `${SITE}trades/?tab=trades`;
  else if (p.kind === "share_accepted") url = `${SITE}colecao/`;
  else if (ref.slug) url = `${SITE}comunidades/?c=${encodeURIComponent(ref.slug)}${["event", "rsvp", "event_soon"].includes(p.kind) ? "#mesas" : ""}`;
  if (p.kind === "event_near") return { title: "Evento novo perto de você", body: [text, ref.store, ref.at ? new Date(ref.at).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : ""].filter(Boolean).join(" · "), url: SITE + "eventos/" };
  if (p.kind === "event_near_many") return { title: "Eventos novos perto de você", body: `${ref.n || "Vários"} eventos novos${text ? ` perto de ${text}` : ""} no Play Hub.`, url: SITE + "eventos/" };
  if (p.kind === "feedback") return { title: `Feedback novo · ${({ bug: "Erro", idea: "Sugestão" } as Json)[ref.fk] || "Outro"}`, body: text || "Abra o admin para ler.", url: SITE + "admin/?tab=feedback" };
  if (p.kind === "event_soon") return { title: "Lembrete de evento", body: text ? `${text} é amanhã ou hoje.` : "Seu evento está chegando.", url };
  const who = p.actor || "Alguém";
  return { title: "Inkwell", body: `${who} ${SAYS[p.kind] || "mandou um aviso"}${text ? `: ${text}` : ""}`, url };
}

Deno.serve(async (req) => {
  if (req.method === "GET" && new URL(req.url).searchParams.has("selftest")) {   // encryption works here? (no sending, no data)
    try {
      const { createECDH, randomBytes } = await import("node:crypto");
      const ec = createECDH("prime256v1"); ec.generateKeys();
      const fake = webpush.generateVAPIDKeys();
      const d = webpush.generateRequestDetails({ endpoint: "https://push.example.invalid/x", keys: { p256dh: ec.getPublicKey().toString("base64url"), auth: randomBytes(16).toString("base64url") } }, "{}", { vapidDetails: { subject: SITE, publicKey: fake.publicKey, privateKey: fake.privateKey } });
      return Response.json({ ok: true, bytes: d.body?.length || 0 });
    } catch (e) { return Response.json({ ok: false, error: String((e as Error)?.message || e).slice(0, 200) }, { status: 500 }); }
  }
  if (req.method === "GET" && new URL(req.url).searchParams.has("apnstest")) {   // is the APNs key usable? (signs, sends nothing)
    try { return Response.json({ ok: !!(await apnsToken()) }); } catch (e) { return Response.json({ ok: false, error: String((e as Error)?.message || e).slice(0, 120) }, { status: 500 }); }
  }
  if (req.method !== "POST") return new Response("POST only", { status: 405 });
  const key = req.headers.get("x-push-key") || "";
  let id = "";
  try { id = String((await req.json())?.id || ""); } catch { /* */ }
  if (!/^[0-9a-f-]{36}$/i.test(id) || !key) return new Response("bad request", { status: 400 });
  let p: Json | null;
  try { p = await rpc("push_payload", { p_id: id, p_key: key }); } catch (e) { return new Response(String((e as Error).message), { status: 403 }); }
  if (!p || !((p.subs || []).length || (p.apns || []).length)) return Response.json({ sent: 0 });
  const m = message(p);
  let apns = 0;
  await Promise.all((p.apns || []).map(async (t: string) => {
    try { await apnsSend(t, m, id); apns++; }
    catch (e) {
      const { status, reason } = e as Json;
      if (status === 410 || (status === 400 && /BadDeviceToken|DeviceTokenNotForTopic/.test(reason))) await rpc("push_device_gone", { p_token: t, p_key: key }).catch(() => {});
      else console.error("apns failed", String((e as Error)?.message || e).slice(0, 200));
    }
  }));
  if (!(p.subs || []).length) return Response.json({ sent: 0, apns });
  if (!p.vapid || /HERE/.test(p.vapid)) return new Response("no vapid key", { status: 500 });
  webpush.setVapidDetails(SITE, VAPID_PUBLIC, p.vapid);
  const payload = JSON.stringify({ ...m, tag: `iw-${id}`, badge: Number(p.unread) || 0 });
  let sent = 0, gone = 0;
  await Promise.all(p.subs.map(async (s: Json) => {
    try {
      await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload, { TTL: 24 * 3600, urgency: "normal" });
      sent++;
    } catch (e) {
      const code = (e as Json)?.statusCode;
      if (code === 404 || code === 410) { gone++; await rpc("push_gone", { p_endpoint: s.endpoint, p_key: key }).catch(() => {}); }
      else console.error("push failed", code, String((e as Error)?.message || e).slice(0, 200));
    }
  }));
  return Response.json({ sent, gone, apns });
});
