// Verify Access assertions independently of the edge policy.
const issuer="https://sparkling-frog-59b8.cloudflareaccess.com";
const audience="a6d5baf08c7ad1fc4d0057ca7bf0cd8a4a5008f9e3974242411e59f7e4d317df";
const decode=s=>Uint8Array.from(atob(s.replace(/-/g,"+").replace(/_/g,"/")),c=>c.charCodeAt(0));
const json=s=>JSON.parse(new TextDecoder().decode(decode(s)));
export async function verifyAccess(request,db,transport=fetch,now=Math.floor(Date.now()/1000)){
 try{
  const token=request.headers.get("Cf-Access-Jwt-Assertion");
  if(!token||token.length>16384)return null;
  const parts=token.split(".");
  if(parts.length!==3||parts.some(p=>! /^[A-Za-z0-9_-]+$/.test(p)))return null;
  const [h,p,s]=parts, header=json(h), claims=json(p);
  if(header.alg!=="RS256"||typeof header.kid!=="string")return null;
  if(claims.iss!==issuer||!Array.isArray(claims.aud)||!claims.aud.includes(audience)||!Number.isFinite(claims.exp)||claims.exp<=now||!Number.isFinite(claims.iat)||claims.iat>now+30||(claims.nbf!==undefined&&(!Number.isFinite(claims.nbf)||claims.nbf>now))||claims.email!=="info@solvantalogistics.com"||typeof claims.sub!=="string"||!claims.sub)return null;
  const response=await transport(issuer+"/cdn-cgi/access/certs",{redirect:"error",signal:AbortSignal.timeout(5000)});
  if(!response.ok)return null;
  const keys=(await response.json()).keys;
  const jwk=keys.find(k=>k.kid===header.kid&&k.kty==="RSA"&&(!k.alg||k.alg==="RS256"));
  if(!jwk)return null;
  const key=await crypto.subtle.importKey("jwk",jwk,{name:"RSASSA-PKCS1-v1_5",hash:"SHA-256"},false,["verify"]);
  if(!await crypto.subtle.verify("RSASSA-PKCS1-v1_5",key,decode(s),new TextEncoder().encode(h+"."+p)))return null;
  const user=await db.prepare("SELECT id,role FROM staff_users WHERE lower(email)=? AND role='admin' AND active=1").bind(claims.email).first();
  return user?.role==="admin"&&user.id?user:null;
 }catch{return null;}
}
