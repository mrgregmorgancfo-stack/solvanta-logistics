import {derivePassword,decodeStoredHash,encodeStoredHash,strongPassword,storedPassword,randomHex,sha256,safeEqual,cookieValue,cookie,iso,rateLimit,rateResponse,audit} from "./_security.js";
import {generateTotpSecret,encryptTotpSecret,decryptTotpSecret,verifyTotp,generateRecoveryCodes,hashRecoveryCode} from "./_2fa.js";
export function json(data,status=200,headers={}){return new Response(JSON.stringify(data),{status,headers:{"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store",...headers}});}
export const fail=(message,status=400)=>json({ok:false,error:message},status);
export async function readBody(request){try{return await request.json();}catch{return null;}}
const b64url=bytes=>btoa(String.fromCharCode(...bytes)).replace(/=/g,"").replace(/\+/g,"-").replace(/\//g,"_");
function unb64url(s){s=s.replace(/-/g,"+").replace(/_/g,"/");while(s.length%4)s+="=";return Uint8Array.from(atob(s),c=>c.charCodeAt(0));}
export async function hashPassword(password){
 const salt=crypto.getRandomValues(new Uint8Array(16));
 return {salt:b64url(salt),hash:encodeStoredHash(b64url(await strongPassword(password,salt)))};
}
async function verifyPassword(env,user,password){
 const stored=decodeStoredHash(user?.password_hash);
 if(!stored||!/^[A-Za-z0-9_-]{43}$/.test(stored.hash)||!user.password_salt)return false;
 let salt;
 try{salt=unb64url(user.password_salt);}catch{return false;}
 if(salt.length!==16)return false;
 const candidate=b64url(await storedPassword(password,salt,stored));
 if(!safeEqual(candidate,stored.hash))return false;
 if(stored.legacy){
   const pw=await hashPassword(password);
   const result=await env.DB.prepare("UPDATE staff_users SET password_salt=?,password_hash=? WHERE id=? AND password_hash=? AND password_salt=?").bind(pw.salt,pw.hash,user.id,user.password_hash,user.password_salt).run();
   if(result.meta?.changes!==1)return false;
   user.password_hash=pw.hash; user.password_salt=pw.salt;
 }
 return true;
}
const POLICY={staff:{name:"solvanta_session",idle:900,max:28800},admin:{name:"solvanta_session",idle:600,max:28800},enrollment:{name:"solvanta_enrollment",idle:600,max:600}};
async function issueSession(env,userId,purpose,expectedHash){
 const p=POLICY[purpose],token=randomHex(32),created=iso();
 const result=await env.DB.prepare(`INSERT INTO staff_sessions(token_hash,user_id,purpose,idle_expires_at,absolute_expires_at,created_at)
  SELECT ?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM staff_users WHERE id=? AND active=1 AND role=? AND password_hash=?)`)
   .bind(await sha256(token),userId,purpose,new Date(Date.now()+p.idle*1000).toISOString(),new Date(Date.now()+p.max*1000).toISOString(),created,userId,purpose==="staff"?"staff":"admin",expectedHash).run();
 if(result.meta?.changes!==1)throw new Error("Credentials changed during sign-in");
 return cookie(p.name,token,p.max);
}
export async function sessionUser(request,env,enrollment=false){
 const name=enrollment?"solvanta_enrollment":"solvanta_session",token=cookieValue(request,name);
 if(!token||!/^[a-f0-9]{64}$/.test(token))return null;
 const hash=await sha256(token),t=iso();
 const user=await env.DB.prepare(`SELECT u.id,u.email,u.role,u.active,s.purpose,s.absolute_expires_at,m.enabled
 FROM staff_sessions s JOIN staff_users u ON u.id=s.user_id LEFT JOIN staff_mfa m ON m.user_id=u.id
 WHERE s.token_hash=? AND s.idle_expires_at>? AND s.absolute_expires_at>? AND u.active=1`).bind(hash,t,t).first();
 if(!user||!POLICY[user.purpose])return null;
 if(enrollment ? !(user.purpose==="enrollment"&&user.role==="admin"&&Number(user.enabled||0)===0) :
    !((user.purpose==="staff"&&user.role==="staff")||(user.purpose==="admin"&&user.role==="admin"&&Number(user.enabled)===1)))return null;
 const expiry=new Date(Math.min(Date.now()+POLICY[user.purpose].idle*1000,Date.parse(user.absolute_expires_at))).toISOString();
 const result=await env.DB.prepare("UPDATE staff_sessions SET idle_expires_at=? WHERE token_hash=? AND idle_expires_at>?").bind(expiry,hash,t).run();
 if(result.meta?.changes!==1)return null;
 return {id:user.id,email:user.email,role:user.role,active:Number(user.active)===1,purpose:user.purpose};
}
async function revokeCookie(request,env,name){
 const token=cookieValue(request,name);
 if(token&&/^[a-f0-9]{64}$/.test(token))await env.DB.prepare("DELETE FROM staff_sessions WHERE token_hash=?").bind(await sha256(token)).run();
}
export async function revokeUser(env,userId){
 await env.DB.batch([
   env.DB.prepare("DELETE FROM staff_sessions WHERE user_id=?").bind(userId),
   env.DB.prepare("UPDATE staff_login_challenges SET consumed_at=? WHERE user_id=? AND consumed_at IS NULL").bind(iso(),userId)
 ]);
}

export async function authRoute(path,method,request,env){
 if(path==="auth/me"&&method==="GET"){
   const user=await sessionUser(request,env);
   return user?json({ok:true,user:{email:user.email,role:user.role}}):fail("Not signed in.",401);
 }
 if(method!=="POST")return fail("Endpoint not found.",404);
 if(path==="auth/logout"){
   await revokeCookie(request,env,"solvanta_session");await revokeCookie(request,env,"solvanta_enrollment");
   await audit(env,request,"logout",{outcome:"success"});
   const response=json({ok:true});
   response.headers.append("Set-Cookie",cookie("solvanta_session","",0));
   response.headers.append("Set-Cookie",cookie("solvanta_enrollment","",0));
   return response;
 }
 const body=await readBody(request)||{};
 if(path==="auth/login"){
   const email=String(body.email||"").trim().toLowerCase(),password=String(body.password||"");
   if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||email.length>254||!password||password.length>200)return fail("Invalid sign-in details.",401);
   if(!await rateLimit(env,request,"password_login",email,{max:8,ipMax:40}))return rateResponse();
   let user=await env.DB.prepare("SELECT * FROM staff_users WHERE email=? COLLATE NOCASE").bind(email).first();
   if(!user&&env.ALLOW_ADMIN_BOOTSTRAP==="true"&&String(env.BOOTSTRAP_ADMIN_EMAIL||"").trim().toLowerCase()===email&&
       String(env.BOOTSTRAP_ADMIN_PASSWORD||"").length>=16&&safeEqual(password,env.BOOTSTRAP_ADMIN_PASSWORD)){
     const pw=await hashPassword(password);
     await env.DB.prepare(`INSERT INTO staff_users(id,email,role,password_salt,password_hash,active,created_at)
       SELECT ?,?,'admin',?,?,1,? WHERE NOT EXISTS(SELECT 1 FROM staff_users)`).bind(crypto.randomUUID(),email,pw.salt,pw.hash,iso()).run();
     user=await env.DB.prepare("SELECT * FROM staff_users WHERE email=? COLLATE NOCASE").bind(email).first();
   }
   if(!user)await strongPassword(password,new Uint8Array(16));
   if(!user||Number(user.active)!==1||!["staff","admin"].includes(user.role)||!await verifyPassword(env,user,password)){
     await audit(env,request,"password_login",{subject:email,outcome:"denied"});return fail("Invalid sign-in details.",401);
   }
   await audit(env,request,"password_login",{userId:user.id,outcome:"password_verified"});
   if(user.role==="staff")return json({ok:true,user:{email:user.email,role:user.role}},200,{"Set-Cookie":await issueSession(env,user.id,"staff",user.password_hash)});
   // No admin cookie is issued until the authenticator has been verified.
   if(!env.ADMIN_2FA_ENCRYPTION_KEY)return fail("Administrator MFA is not configured.",503);
   const mfa=await env.DB.prepare("SELECT enabled FROM staff_mfa WHERE user_id=?").bind(user.id).first();
   if(Number(mfa?.enabled)!==1)return json({ok:true,requires_enrollment:true},200,{"Set-Cookie":await issueSession(env,user.id,"enrollment",user.password_hash)});
   const token=randomHex(32),t=iso();
   await env.DB.batch([
     env.DB.prepare("UPDATE staff_login_challenges SET consumed_at=? WHERE user_id=? AND consumed_at IS NULL").bind(t,user.id),
     env.DB.prepare("INSERT INTO staff_login_challenges(challenge_hash,user_id,expires_at,attempts,created_at,consumed_at) SELECT ?,?,?,0,?,NULL WHERE EXISTS(SELECT 1 FROM staff_users WHERE id=? AND password_hash=? AND active=1 AND role='admin')").bind(await sha256(token),user.id,new Date(Date.now()+300000).toISOString(),t,user.id,user.password_hash)
   ]);
   return json({ok:true,requires_2fa:true,challenge_token:token,expires_in:300});
 }
 if(path==="auth/mfa/setup"||path==="auth/mfa/confirm"){
   const user=await sessionUser(request,env,true);
   if(!user)return fail("Restricted enrollment session required.",401);
   if(!await rateLimit(env,request,path,user.id,{max:10,ipMax:40}))return rateResponse();
   if(path==="auth/mfa/setup"){
     const secret=generateTotpSecret(),encrypted=await encryptTotpSecret(secret,env);
     const result=await env.DB.prepare(`INSERT INTO staff_mfa(user_id,secret_ciphertext,secret_iv,enabled,created_at)
       VALUES(?,?,?,0,?) ON CONFLICT(user_id) DO UPDATE SET secret_ciphertext=excluded.secret_ciphertext,secret_iv=excluded.secret_iv,created_at=excluded.created_at
       WHERE staff_mfa.enabled=0`).bind(user.id,encrypted.ciphertext,encrypted.iv,iso()).run();
     if(result.meta?.changes!==1)return fail("Enrollment already completed.",409);
     return json({ok:true,secret});
   }
   const code=String(body.code||"").trim();
   const record=await env.DB.prepare("SELECT * FROM staff_mfa WHERE user_id=? AND enabled=0").bind(user.id).first();
   if(!record)return fail("Start enrollment first.",400);
   const matched=await verifyTotp(await decryptTotpSecret(record.secret_ciphertext,record.secret_iv,env),code);
   if(matched===null){await audit(env,request,"mfa_enrollment",{userId:user.id,outcome:"denied"});return fail("Invalid authenticator code.",401);}
   const result=await env.DB.prepare("UPDATE staff_mfa SET enabled=1,last_used_step=?,enabled_at=? WHERE user_id=? AND enabled=0 AND secret_ciphertext=? AND secret_iv=?")
     .bind(matched,iso(),user.id,record.secret_ciphertext,record.secret_iv).run();
   if(result.meta?.changes!==1)return fail("Enrollment changed. Sign in again.",409);
   const codes=generateRecoveryCodes(10);
   try{
     const inserts=await Promise.all(codes.map(async code=>env.DB.prepare("INSERT INTO staff_recovery_codes(code_hash,user_id,created_at,used_at) VALUES(?,?,?,NULL)").bind(await hashRecoveryCode(code),user.id,iso())));
     await env.DB.batch(inserts);
   }catch(e){await env.DB.prepare("UPDATE staff_mfa SET enabled=0,last_used_step=NULL,enabled_at=NULL WHERE user_id=? AND last_used_step=?").bind(user.id,matched).run();throw e;}
   await revokeCookie(request,env,"solvanta_enrollment");
   await audit(env,request,"mfa_enrollment",{userId:user.id,outcome:"success"});
   return json({ok:true,recovery_codes:codes},200,{"Set-Cookie":cookie("solvanta_enrollment","",0)});
 }
 if(path==="auth/mfa/verify"){
   const token=String(body.challenge_token||""),code=String(body.code||"").trim();
   if(!/^[a-f0-9]{64}$/.test(token)||code.length>40||!code)return fail("Invalid verification request.",400);
   if(!await rateLimit(env,request,"admin_mfa",token,{max:10,ipMax:40}))return rateResponse();
   const hash=await sha256(token),t=iso();
   const challenge=await env.DB.prepare(`SELECT c.*,u.email,u.password_hash,m.secret_ciphertext,m.secret_iv,m.last_used_step
     FROM staff_login_challenges c JOIN staff_users u ON u.id=c.user_id JOIN staff_mfa m ON m.user_id=u.id
     WHERE c.challenge_hash=? AND c.consumed_at IS NULL AND c.expires_at>? AND c.attempts<5 AND u.active=1 AND u.role='admin' AND m.enabled=1`).bind(hash,t).first();
   if(!challenge)return fail("Invalid or expired challenge.",401);
   const attempted=await env.DB.prepare("UPDATE staff_login_challenges SET attempts=attempts+1 WHERE challenge_hash=? AND consumed_at IS NULL AND expires_at>? AND attempts<5").bind(hash,t).run();
   if(attempted.meta?.changes!==1)return fail("Invalid or expired challenge.",401);
   let verified=false;
   if(/^\d{6}$/.test(code)){
     const matched=await verifyTotp(await decryptTotpSecret(challenge.secret_ciphertext,challenge.secret_iv,env),code);
     if(matched!==null){
       const update=await env.DB.prepare("UPDATE staff_mfa SET last_used_step=? WHERE user_id=? AND enabled=1 AND (last_used_step IS NULL OR last_used_step<?)").bind(matched,challenge.user_id,matched).run();
       verified=update.meta?.changes===1;
     }
   }else if(/^[A-Fa-f0-9]{24}$/.test(code.replace(/-/g,""))){
     const update=await env.DB.prepare("UPDATE staff_recovery_codes SET used_at=? WHERE code_hash=? AND user_id=? AND used_at IS NULL").bind(t,await hashRecoveryCode(code),challenge.user_id).run();
     verified=update.meta?.changes===1;
   }
   if(!verified){await audit(env,request,"admin_mfa",{userId:challenge.user_id,outcome:"denied"});return fail("Invalid or previously used code.",401);}
   const consumed=await env.DB.prepare("UPDATE staff_login_challenges SET consumed_at=? WHERE challenge_hash=? AND consumed_at IS NULL AND expires_at>?").bind(t,hash,iso()).run();
   if(consumed.meta?.changes!==1)return fail("Challenge changed. Sign in again.",409);
   await audit(env,request,"admin_mfa",{userId:challenge.user_id,outcome:"success"});
   return json({ok:true,user:{email:challenge.email,role:"admin"}},200,{"Set-Cookie":await issueSession(env,challenge.user_id,"admin",challenge.password_hash)});
 }
 return fail("Endpoint not found.",404);
}
