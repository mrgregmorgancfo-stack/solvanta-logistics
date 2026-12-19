import test from "node:test";
import assert from "node:assert/strict";
import {database,request,sessionCookie,testKey,totp} from "./d1.mjs";
import {onRequest} from "../functions/api/[[path]].js";
import {derivePassword,rateLimit,sha256} from "../functions/api/_security.js";
import {hashPassword} from "../functions/api/_auth.js";
const p="LocalOnlyPassword123!";
const create=()=>{const {raw,DB}=database();return {raw,env:{DB,ADMIN_2FA_ENCRYPTION_KEY:testKey()}}};
const call=(env,path,body,cookie="",method)=>onRequest({env,request:request("/api/"+path,body,cookie,"203.0.113.5",method)});
async function seed(raw,id,role="staff",legacy=false){
 const salt=crypto.getRandomValues(new Uint8Array(16));
 const pw=legacy?{salt:Buffer.from(salt).toString("base64url"),hash:Buffer.from(await derivePassword(p,salt,100000)).toString("base64url")}:await hashPassword(p);
 raw.prepare("INSERT INTO staff_users(id,email,role,password_salt,password_hash,active,created_at) VALUES(?,?,?,?,?,1,?)").run(id,id+"@example.test",role,pw.salt,pw.hash,new Date().toISOString());
}
test("staff login upgrades legacy hashes; role separation, expiry, and logout",async ()=>{
 const {raw,env}=create();await seed(raw,"staff","staff",true);
 const r=await call(env,"auth/login",{email:"staff@example.test",password:p});
 assert.equal(r.status,200);const cookie=sessionCookie(r);assert.match(cookie,/^solvanta_session=[0-9a-f]{64}$/);
 assert.match(raw.prepare("SELECT password_hash FROM staff_users WHERE id='staff'").get().password_hash,/^scrypt-/);
 assert.equal((await call(env,"shipments",undefined,cookie)).status,200);assert.equal((await call(env,"staff",undefined,cookie)).status,403);
 assert.equal((await call(env,"auth/logout",{},cookie)).status,200);assert.equal((await call(env,"auth/me",undefined,cookie)).status,401);
 const r2=await call(env,"auth/login",{email:"staff@example.test",password:p});assert.equal(r2.status,200);
 raw.exec("UPDATE staff_sessions SET idle_expires_at='2000-01-01T00:00:00.000Z'");assert.equal((await call(env,"auth/me",undefined,sessionCookie(r2))).status,401);
});
test("admin bootstrap requires opt-in and MFA; enrollment has no private access; recovery code single use",async ()=>{
 const {raw,env}=create();env.BOOTSTRAP_ADMIN_EMAIL="admin@example.test";env.BOOTSTRAP_ADMIN_PASSWORD=p;
 let r=await call(env,"auth/login",{email:env.BOOTSTRAP_ADMIN_EMAIL,password:p});assert.equal(r.status,401);
 env.ALLOW_ADMIN_BOOTSTRAP="true";
 r=await call(env,"auth/login",{email:env.BOOTSTRAP_ADMIN_EMAIL,password:p});assert.equal(r.status,200);assert.ok((await r.json()).requires_enrollment);
 const limited=sessionCookie(r);assert.ok(limited.startsWith("solvanta_enrollment="));assert.equal((await call(env,"staff",undefined,limited.replace("solvanta_enrollment","solvanta_session"))).status,401);
 r=await call(env,"auth/mfa/setup",{},limited);assert.equal(r.status,200);const secret=(await r.json()).secret;
 assert.ok(secret);assert.equal(raw.prepare("SELECT secret_ciphertext FROM staff_mfa").get().secret_ciphertext.includes(secret),false);
 r=await call(env,"auth/mfa/confirm",{code:await totp(secret)},limited);assert.equal(r.status,200);const codes=(await r.json()).recovery_codes;assert.equal(codes.length,10);
 assert.equal((await call(env,"auth/mfa/setup",{},limited)).status,401);
 r=await call(env,"auth/login",{email:env.BOOTSTRAP_ADMIN_EMAIL,password:p});const c=(await r.json()).challenge_token;
 r=await call(env,"auth/mfa/verify",{challenge_token:c,code:codes[0]});assert.equal(r.status,200);const admin=sessionCookie(r);
 assert.equal((await call(env,"staff",undefined,admin)).status,200);
 assert.equal((await call(env,"auth/mfa/verify",{challenge_token:c,code:codes[0]})).status,401);
 const c2=(await (await call(env,"auth/login",{email:env.BOOTSTRAP_ADMIN_EMAIL,password:p})).json()).challenge_token;
 assert.equal((await call(env,"auth/mfa/verify",{challenge_token:c2,code:codes[0]})).status,401);
 const fresh=(await (await call(env,"auth/login",{email:env.BOOTSTRAP_ADMIN_EMAIL,password:p})).json()).challenge_token;
 const nextCode=await totp(secret,Date.now()+30000);
 assert.equal((await call(env,"auth/mfa/verify",{challenge_token:fresh,code:nextCode})).status,200);
 const fresh2=(await (await call(env,"auth/login",{email:env.BOOTSTRAP_ADMIN_EMAIL,password:p})).json()).challenge_token;
 assert.equal((await call(env,"auth/mfa/verify",{challenge_token:fresh2,code:nextCode})).status,401);
 // Changing a staff password atomically invalidates any previous session.
 await seed(raw,"11111111-1111-1111-1111-111111111111");
 const old=sessionCookie(await call(env,"auth/login",{email:"11111111-1111-1111-1111-111111111111@example.test",password:p}));
 r=await call(env,"staff/11111111-1111-1111-1111-111111111111",{password:"ReplacementPassword123!"},admin,"PATCH");
 assert.equal(r.status,200);assert.equal((await call(env,"auth/me",undefined,old)).status,401);
});
test("public tracking stays public; private calls, cookie forgery and cross-origin mutations denied",async ()=>{
 const {env}=create();assert.equal((await call(env,"track?ref=SOL-TEST123")).status,404);
 assert.equal((await call(env,"shipments")).status,401);
 assert.equal((await call(env,"auth/me",undefined,"solvanta_session="+("a".repeat(64)))).status,401);
 const r=await onRequest({env,request:new Request("https://example.test/api/auth/logout",{method:"POST",headers:{Origin:"https://evil.test"}})});assert.equal(r.status,403);
});
test("rate limit stores attempt counters and audit events",async ()=>{
 const {raw,env}=create();for(let i=0;i<3;i++)assert.equal(await rateLimit(env,request("/",{}),"test","same",{max:2,ipMax:9}),i<2);
 assert.equal(raw.prepare("SELECT count(*) AS n FROM auth_events WHERE outcome='rate_limited'").get().n,1);
});

test("password failure, tampered origin and role change cannot obtain privileged session",async ()=>{
 const {raw,env}=create();await seed(raw,"worker");
 assert.equal((await call(env,"auth/login",{email:"worker@example.test",password:"incorrect"})).status,401);
 const r=await call(env,"auth/login",{email:"worker@example.test",password:p});const cookie=sessionCookie(r);
 raw.exec("UPDATE staff_users SET role='admin' WHERE id='worker'");
 assert.equal((await call(env,"staff",undefined,cookie)).status,401);
 assert.equal((await call(env,"auth/login",{email:"worker@example.test",password:p})).status,200);
});
