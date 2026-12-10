// LOCAL TEST HARNESS ONLY. Preloaded into `next start` (NODE_OPTIONS=--require …) by the app-flow suite:
// email (Resend), push (Expo / FCM) and SMS (Twilio) calls never leave the machine. Each one is
// appended to $RIO_CAPTURE_FILE as one JSON line, and a plausible success answer is returned.
const fs = require("node:fs");
const file = process.env.RIO_CAPTURE_FILE || "/tmp/rio-app-flows-outbound.jsonl";
const HOSTS = /(^|\.)(api\.resend\.com|exp\.host|fcm\.googleapis\.com|api\.twilio\.com|identitytoolkit\.googleapis\.com)$/;
const realFetch = globalThis.fetch;
globalThis.fetch = async function captured(input, init) {
  let url;
  try {
    url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
  } catch {
    return realFetch(input, init);
  }
  if (!HOSTS.test(url.hostname)) return realFetch(input, init);
  let body = init && init.body;
  if (body && typeof body !== "string") body = Buffer.isBuffer(body) ? body.toString("utf8") : String(body);
  let parsed = body;
  try { parsed = JSON.parse(body); } catch {}
  if (parsed && Array.isArray(parsed.attachments)) parsed.attachments = parsed.attachments.map((a) => ({ filename: a.filename, bytes: Buffer.from(String(a.content || ""), "base64").length, pdf: Buffer.from(String(a.content || ""), "base64").subarray(0, 5).toString() === "%PDF-" }));
  if (parsed && typeof parsed.html === "string") parsed.html = parsed.html.slice(0, 4000);
  fs.appendFileSync(file, JSON.stringify({ at: new Date().toISOString(), host: url.hostname, path: url.pathname, body: parsed }) + "\n");
  const reply = url.hostname === "exp.host" ? { data: (Array.isArray(parsed) ? parsed : [parsed]).map(() => ({ status: "ok", id: "captured" })) } : { id: "captured", sid: "SMcaptured", name: "captured" };
  return new Response(JSON.stringify(reply), { status: 200, headers: { "content-type": "application/json" } });
};
