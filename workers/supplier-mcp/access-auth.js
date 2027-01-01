// Verify Access assertions independently of the edge policy.
// Managed OAuth bearer tokens are opaque; only trust the signed Access assertion.
const decode=s=>Uint8Array.from(atob(s.replace(/-/g,"+").replace(/_/g,"/")),c=>c.charCodeAt(0));
const json=s=>JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(decode(s)));
const object=x=>x!==null&&typeof x==="object"&&!Array.isArray(x);

export async function verifyAccess(request,db,transport=fetch,now=Math.floor(Date.now()/1000),diagnostic=()=>{},config={}){
 const {MCP_ACCESS_ISSUER:issuer,MCP_ACCESS_AUDIENCE:audience,MCP_ADMIN_EMAIL:adminEmail}=config;
 // Only these fixed categories and booleans are emitted; never log token material,
 // claim values, email, subject, key ID, URLs, request data or exception messages.
 const token=request.headers.get("Cf-Access-Jwt-Assertion");
 const bearerPresent=/^Bearer\s+\S+$/i.test(request.headers.get("Authorization")||"");
 const report=(reason)=>{
  try{diagnostic({event:"supplier_mcp_access",reason,assertionPresent:token!==null,bearerPresent});}catch{/* Diagnostics cannot affect authorization. */}
 };
 const deny=reason=>{report(reason);return null;};
 if(typeof issuer!=="string"||!/^https:\/\/[a-z0-9-]+\.cloudflareaccess\.com$/.test(issuer)||
    typeof audience!=="string"||!/^[a-f0-9]{64}$/.test(audience)||
    typeof adminEmail!=="string"||!adminEmail.includes("@"))return deny("configuration_invalid");
 if(!token)return deny("assertion_missing");
 if(token.length>16384)return deny("assertion_too_large");
 const parts=token.split(".");
 if(parts.length!==3||parts.some(p=>! /^[A-Za-z0-9_-]+$/.test(p)))return deny("assertion_malformed");
 const [h,p,s]=parts;
 let header,claims;
 try{header=json(h);claims=json(p);}catch{return deny("assertion_malformed");}
 if(!object(header)||!object(claims))return deny("assertion_malformed");
 if(header.alg!=="RS256"||typeof header.kid!=="string"||!header.kid||header.crit!==undefined)return deny("header_rejected");
 if(claims.iss!==issuer)return deny("issuer_mismatch");
 // JWT audience permits a single string or an array. Match the exact Access app.
 const aud=claims.aud;
 if(!(aud===audience||(Array.isArray(aud)&&aud.every(a=>typeof a==="string")&&aud.includes(audience))))return deny("audience_mismatch");
 if(!Number.isFinite(claims.exp)||claims.exp<=now)return deny("expiry_invalid");
 if(!Number.isFinite(claims.iat)||claims.iat>now+30||claims.iat>=claims.exp)return deny("issued_at_invalid");
 if(claims.nbf!==undefined&&(!Number.isFinite(claims.nbf)||claims.nbf>now))return deny("not_yet_valid");
 if(typeof claims.email!=="string"||claims.email.toLowerCase()!==adminEmail)return deny("administrator_mismatch");
 if(typeof claims.sub!=="string"||!claims.sub.trim())return deny("subject_invalid");
 let keys;
 const controller=new AbortController();
 const timer=setTimeout(()=>controller.abort(),5000);
 try{
  const response=await transport.call(globalThis,issuer+"/cdn-cgi/access/certs",{redirect:"error",headers:{Accept:"application/json"},signal:controller.signal});
  if(!response.ok)return deny("jwks_http_"+response.status);
  keys=(await response.json()).keys;
  if(!Array.isArray(keys))return deny("jwks_invalid_format");
 }catch(error){
  if(controller.signal.aborted)return deny("jwks_timeout");
  if(error instanceof SyntaxError)return deny("jwks_invalid_json");
  if(error instanceof TypeError)return deny("jwks_transport_error");
  return deny("jwks_unavailable");
 }finally{clearTimeout(timer);}
 const matches=keys.filter(k=>object(k)&&k.kid===header.kid&&k.kty==="RSA"&&(!k.alg||k.alg==="RS256")&&(!k.use||k.use==="sig"));
 if(matches.length!==1)return deny("signing_key_rejected");
 try{
  const key=await crypto.subtle.importKey("jwk",matches[0],{name:"RSASSA-PKCS1-v1_5",hash:"SHA-256"},false,["verify"]);
  if(!await crypto.subtle.verify("RSASSA-PKCS1-v1_5",key,decode(s),new TextEncoder().encode(h+"."+p)))return deny("signature_invalid");
 }catch{return deny("signature_invalid");}
 try{
  const user=await db.prepare("SELECT id,role FROM staff_users WHERE lower(email)=? AND role='admin' AND active=1").bind(adminEmail).first();
  if(user?.role!=="admin"||!user.id)return deny("administrator_inactive");
  report("authorized");
  return user;
 }catch{return deny("administrator_lookup_failed");}
}
