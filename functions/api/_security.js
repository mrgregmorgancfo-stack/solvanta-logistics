import {scrypt} from "node:crypto";
// Shared security primitives. No passwords, OTPs, tokens or raw identifiers in logs.
const encoder = new TextEncoder();
export const LEGACY_ITERATIONS = 100000;
export const PASSWORD_SCHEME = "scrypt-16384-8-5";
export const iso = () => new Date().toISOString();
export const randomHex = (length = 32) => [...crypto.getRandomValues(new Uint8Array(length))].map(b => b.toString(16).padStart(2, "0")).join("");
export async function sha256(value) {
  return [...new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(value)))].map(b => b.toString(16).padStart(2, "0")).join("");
}
export function safeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  let diff = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return diff === 0;
}
export async function derivePassword(password, salt, iterations) {
  const key = await crypto.subtle.importKey("raw", encoder.encode(password), "PBKDF2", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({name:"PBKDF2", salt, iterations, hash:"SHA-256"}, key, 256));
}
// Workerd WebCrypto caps PBKDF2 at 100,000 iterations. Use native scrypt
// with an OWASP-recommended 16 MiB parameter set and version-tag new hashes.
export async function strongPassword(password,salt) {
  return await new Promise((resolve,reject)=>scrypt(password,salt,32,
    {N:16384,r:8,p:5,maxmem:32*1024*1024},(error,key)=>error?reject(error):resolve(new Uint8Array(key))));
}
export function decodeStoredHash(stored) {
  if (typeof stored !== "string") return null;
  if (!stored.includes("$")) return {legacy:true,hash:stored};
  const [scheme,hash,...extra]=stored.split("$");
  return scheme===PASSWORD_SCHEME && hash && !extra.length ? {legacy:false,hash}:null;
}
export function encodeStoredHash(hash) {return PASSWORD_SCHEME+"$"+hash;}
export async function storedPassword(password,salt,item) {
  return item.legacy?derivePassword(password,salt,LEGACY_ITERATIONS):strongPassword(password,salt);
}
export function originAllowed(request) {
  if (["GET", "HEAD", "OPTIONS"].includes(request.method.toUpperCase())) return true;
  const origin = request.headers.get("Origin");
  if (origin) return origin === new URL(request.url).origin;
  // Non-browser clients may omit Origin, but browsers with cross-origin or cross-site metadata cannot.
  const site = request.headers.get("Sec-Fetch-Site");
  return !site || site === "same-origin" || site === "none";
}
export async function audit(env, request, event, {subject = "", userId = null, outcome = "info"} = {}) {
  // The event type is a developer-defined label, not raw user input.
  const ip = request.headers.get("CF-Connecting-IP") || "unknown";
  const subjectHash = subject ? await sha256(subject.toLowerCase().slice(0, 254)) : null;
  const ipHash = await sha256(ip);
  await env.DB.prepare("INSERT INTO auth_events(id,event,subject_hash,ip_hash,user_id,outcome,created_at) VALUES(?,?,?,?,?,?,?)")
    .bind(crypto.randomUUID(), event, subjectHash, ipHash, userId, outcome, iso()).run();
}
// Atomic, fixed-window counters shared across isolates. Counters fail closed if database unavailable.
export async function rateLimit(env, request, action, subject, {max = 10, ipMax = 40, windowSeconds = 900} = {}) {
  const ip = request.headers.get("CF-Connecting-IP") || "unknown";
  const bucket = Math.floor(Date.now() / (windowSeconds * 1000));
  const expires = (bucket + 2) * windowSeconds;
  const scope = subject ? [[`subject:${subject.toLowerCase().slice(0,254)}`, max], [`ip:${ip}`, ipMax]] : [[`ip:${ip}`, ipMax]];
  let allowed = true;
  for (const [value, limit] of scope) {
    const key = await sha256(`${action}:${value}:${bucket}`);
    const row = await env.DB.prepare(`INSERT INTO auth_rate_limits(bucket_key, hits, expires_at) VALUES (?,1,?)
      ON CONFLICT(bucket_key) DO UPDATE SET hits = hits + 1 RETURNING hits`).bind(key, expires).first();
    if (!row || Number(row.hits) > limit) allowed = false;
  }
  if (!allowed) await audit(env, request, action, {subject, outcome:"rate_limited"});
  return allowed;
}
export const rateResponse = () => new Response(JSON.stringify({ok:false,error:"Too many requests. Try again later."}),{status:429,headers:{"Content-Type":"application/json","Cache-Control":"no-store","Retry-After":"900"}});
export function cookieValue(request, name) {
  const found = (request.headers.get("Cookie") || "").split(";").map(x => x.trim()).find(x => x.startsWith(name+"="));
  return found ? found.slice(name.length+1) : null;
}
export function cookie(name, token, age) {
  return `${name}=${token}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${age}`;
}
