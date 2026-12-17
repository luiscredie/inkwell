// profile-reminders: the e-mail "complete seu perfil" (supabase/profile_reminders.sql). Once a day pg_cron calls it with the
// x-push-key header; it asks the database who is due (no @ address or no 18+ yet, every 15 days, at most 4 times) and
// sends each one through the Inkwell Gmail over SMTP on port 465 (Edge Functions can't use 25 or 587).
// Secrets (Supabase → Edge Functions → Secrets): GMAIL_APP_PASSWORD (an app password of the Gmail account, set by Luis),
// GMAIL_USER (optional, default inkwell.lorcana@gmail.com).
// Body {"dry":true}: list who is due, send nothing. Body {"test_to":"x@y"}: one sample to that address, nothing marked.
const URL_ = Deno.env.get("SUPABASE_URL")!;
const KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const USER = (Deno.env.get("GMAIL_USER") || "inkwell.lorcana@gmail.com").trim();
const PASS = (Deno.env.get("GMAIL_APP_PASSWORD") || "").replace(/\s+/g, "");
const SITE = "https://inkwell.com.br";

type Due = { user_id: string; email: string; name: string | null; no_handle: boolean; no_adult: boolean; token: string; n: number };

const rpc = async (name: string, body: unknown) => {
  const r = await fetch(`${URL_}/rest/v1/rpc/${name}`, {
    method: "POST", headers: { apikey: KEY, Authorization: `Bearer ${KEY}`, "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  if (!r.ok) throw new Error(`${name} ${r.status} ${(await r.text()).slice(0, 120)}`);
  return r.status === 204 ? null : r.json();
};

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]!));
const b64 = (s: string) => { const b = new TextEncoder().encode(s); let t = ""; for (const x of b) t += String.fromCharCode(x); return btoa(t); };
const wrap = (s: string) => s.replace(/.{1,76}/g, "$&\r\n");

function message(d: Due) {
  const hi = d.name ? `Oi, ${d.name}!` : "Oi!";
  const missing = [d.no_handle ? "escolher o endereço do seu perfil (o @)" : "", d.no_adult ? "confirmar que você tem 18 anos ou mais" : ""].filter(Boolean);
  const what = missing.length ? missing.join(" e ") : "terminar seu perfil";
  const go = `${SITE}/perfil/?editar=1`, stop = `${SITE}/email-parado/?t=${d.token}`;
  const subject = "Seus amigos ainda não veem seu perfil no Inkwell";
  const text = `${hi}\n\nSeus amigos no Inkwell ainda não conseguem abrir o seu perfil. Para isso, falta ${what}. Leva um minuto:\n${go}\n\n` +
    `Com o perfil completo, seus amigos veem sua vitrine, seu deck em destaque e podem deixar recados. Se o perfil for privado, só eles veem.\n\n` +
    `— Inkwell\n\nNão quer mais receber este lembrete? ${stop}\n`;
  const html = `<!doctype html><html><body style="margin:0;background:#f3f5f9;font:16px/1.5 -apple-system,Segoe UI,Roboto,sans-serif;color:#14213d">
<div style="max-width:520px;margin:0 auto;padding:28px 20px"><div style="background:#fff;border-radius:16px;padding:28px">
<p style="margin:0 0 12px;font-weight:700;font-size:18px">${esc(hi)}</p>
<p style="margin:0 0 16px">Seus amigos no Inkwell ainda não conseguem abrir o seu perfil. Para isso, falta <b>${esc(what)}</b>. Leva um minuto.</p>
<p style="margin:0 0 20px"><a href="${go}" style="display:inline-block;background:#0b192c;color:#fff;text-decoration:none;padding:12px 20px;border-radius:999px;font-weight:700">Completar meu perfil</a></p>
<p style="margin:0;color:#55627a;font-size:14px">Com o perfil completo, seus amigos veem sua vitrine, seu deck em destaque e podem deixar recados. Se o perfil for privado, só eles veem.</p>
</div><p style="margin:16px 4px 0;color:#7b879c;font-size:12px">Você recebe este lembrete porque tem uma conta no Inkwell (inkwell.com.br). <a href="${stop}" style="color:#7b879c">Não quero mais receber</a>.</p></div></body></html>`;
  const boundary = "iw" + crypto.randomUUID().replace(/-/g, "");
  const headers = [
    `From: =?UTF-8?B?${b64("Inkwell")}?= <${USER}>`, `To: <${d.email}>`, `Subject: =?UTF-8?B?${b64(subject)}?=`,
    `Date: ${new Date().toUTCString().replace("GMT", "+0000")}`, `Message-ID: <${crypto.randomUUID()}@inkwell.com.br>`,
    `MIME-Version: 1.0`, `List-Unsubscribe: <${stop}>`, `Content-Type: multipart/alternative; boundary="${boundary}"`,
  ];
  return [...headers, "", `--${boundary}`, "Content-Type: text/plain; charset=UTF-8", "Content-Transfer-Encoding: base64", "", wrap(b64(text)),
    `--${boundary}`, "Content-Type: text/html; charset=UTF-8", "Content-Transfer-Encoding: base64", "", wrap(b64(html)), `--${boundary}--`, ""].join("\r\n");
}

// A small SMTP client: implicit TLS on 465, AUTH PLAIN, one connection for the whole batch.
class Smtp {
  private conn!: Deno.TlsConn; private buf = ""; private dec = new TextDecoder(); private enc = new TextEncoder();
  async open() { this.conn = await Deno.connectTls({ hostname: "smtp.gmail.com", port: 465 }); await this.reply(220);
    await this.cmd("EHLO inkwell.com.br", 250); await this.cmd(`AUTH PLAIN ${b64(`\0${USER}\0${PASS}`)}`, 235); }
  private async reply(want: number): Promise<string> {
    for (;;) {
      const lines = this.buf.split("\r\n"); const done = lines.findIndex((l) => /^\d{3} /.test(l));
      if (done >= 0) { const out = lines.slice(0, done + 1).join("\n"); this.buf = lines.slice(done + 1).join("\r\n");
        if (+out.split("\n").at(-1)!.slice(0, 3) !== want) throw new Error(`smtp ${out.slice(0, 160)}`); return out; }
      const chunk = new Uint8Array(4096); const n = await this.conn.read(chunk); if (n === null) throw new Error("smtp closed");
      this.buf += this.dec.decode(chunk.subarray(0, n));
    }
  }
  private async cmd(line: string, want: number) { await this.conn.write(this.enc.encode(line + "\r\n")); return this.reply(want); }
  async send(to: string, data: string) {
    await this.cmd(`MAIL FROM:<${USER}>`, 250); await this.cmd(`RCPT TO:<${to}>`, 250); await this.cmd("DATA", 354);
    await this.conn.write(this.enc.encode(data.replace(/\r\n\./g, "\r\n..") + "\r\n.\r\n")); await this.reply(250);
  }
  async close() { try { await this.cmd("QUIT", 221); } catch { /* */ } try { this.conn.close(); } catch { /* */ } }
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response("POST only", { status: 405 });
  const key = req.headers.get("x-push-key") || "";
  if (!key) return new Response("no key", { status: 401 });
  let body: { dry?: boolean; test_to?: string } = {};
  try { body = await req.json(); } catch { /* empty body */ }
  let due: Due[];
  try { due = (await rpc("profile_reminders_due", { p_key: key })) || []; } catch (e) { return new Response(String((e as Error).message), { status: 403 }); }
  if (body.dry) return Response.json({ due: due.length, list: due.map((d) => ({ n: d.n, no_handle: d.no_handle, no_adult: d.no_adult })) });
  if (!PASS) return Response.json({ error: "GMAIL_APP_PASSWORD is not set" }, { status: 500 });
  const smtp = new Smtp(); const report = { due: due.length, sent: 0, errors: 0 };
  try {
    await smtp.open();
    if (body.test_to && /^\S+@\S+\.\S+$/.test(body.test_to)) {
      await smtp.send(body.test_to, message({ user_id: "", email: body.test_to, name: "Luís", no_handle: true, no_adult: true, token: "0".repeat(32), n: 1 }));
      return Response.json({ test: "sent" });
    }
    for (const d of due) {
      try { await smtp.send(d.email, message(d)); await rpc("profile_reminder_sent", { p_key: key, p_user: d.user_id }); report.sent++; }
      catch (e) { report.errors++; console.error("send", String((e as Error).message).slice(0, 160)); }
    }
  } catch (e) { console.error("smtp", String((e as Error).message).slice(0, 160)); return Response.json({ ...report, error: "smtp" }, { status: 502 }); }
  finally { await smtp.close(); }
  return Response.json(report);
});
