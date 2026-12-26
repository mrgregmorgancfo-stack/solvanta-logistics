// Public Meta callback; authentication is independent of staff sessions.
const enc = new TextEncoder();
const diagnostic = event => console.info("whatsapp_webhook_processing",{event});
const reply = (body,status=200) => new Response(body,{status,headers:{"Cache-Control":"no-store","Content-Type":"text/plain; charset=utf-8"}});
const hex = b => Array.from(new Uint8Array(b),x=>x.toString(16).padStart(2,"0")).join("");
const digest = async s => hex(await crypto.subtle.digest("SHA-256",enc.encode(s)));
async function equal(a,b) {
 const x=await digest(a), y=await digest(b); let diff=0;
 for(let i=0;i<x.length;i++) diff|=x.charCodeAt(i)^y.charCodeAt(i);
 return diff===0;
}
export async function onRequest({request,env}) {
 const url=new URL(request.url);
 if(request.method==="GET"){
  const token=env.WHATSAPP_WEBHOOK_VERIFY_TOKEN;
  const challenge=url.searchParams.get("hub.challenge");
  if(typeof token!=="string"||token.length<32) {
   console.warn("whatsapp_webhook_config", {stage:"verification",reason:token==null?"missing":typeof token!=="string"?"invalid_type":"too_short"});
   return reply("Unavailable",503);
  }
  if(url.searchParams.get("hub.mode")!=="subscribe"||!challenge||!await equal(url.searchParams.get("hub.verify_token")||"",token)) return reply("Forbidden",403);
  return reply(challenge);
 }
 if(request.method!=="POST") return reply("Method not allowed",405);
 const missing=["DB","META_APP_SECRET","WHATSAPP_PHONE_NUMBER_ID","WHATSAPP_BUSINESS_ACCOUNT_ID"].filter(name=>!env[name]);
 if(missing.length){
  console.warn("whatsapp_webhook_config",{stage:"delivery",missing});
  return reply("Unavailable",503);
 }
 const sig=request.headers.get("x-hub-signature-256")||"";
 if(!/^sha256=[a-f0-9]{64}$/.test(sig)){diagnostic("signature_rejected");return reply("Forbidden",403);}
 const reader=request.body?.getReader();
 if(!reader) return reply("Bad request",400);
 const chunks=[]; let size=0;
 while(true){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>1048576){await reader.cancel();return reply("Too large",413);}chunks.push(value);}
 const raw=new Uint8Array(size);let offset=0;for(const c of chunks){raw.set(c,offset);offset+=c.length;}
 const key=await crypto.subtle.importKey("raw",enc.encode(env.META_APP_SECRET),{name:"HMAC",hash:"SHA-256"},false,["verify"]);
 const signature=Uint8Array.from(sig.slice(7).match(/../g),x=>parseInt(x,16));
 if(!await crypto.subtle.verify("HMAC",key,signature,raw)){diagnostic("signature_rejected");return reply("Forbidden",403);}
 diagnostic("signature_verified");
 let payload;try{payload=JSON.parse(new TextDecoder().decode(raw));}catch{return reply("Bad request",400);}
 if(payload?.object!=="whatsapp_business_account"){diagnostic("unsupported_event");return reply("Ignored");}
 try{
 const statements=[];const db=env.DB;const ignored=new Set();
 // Preview must never ingest unrelated customer messages. Fail closed if no valid allowlist.
 const preview=url.hostname.endsWith(".solvanta-logistics.pages.dev");
 const rawAllowed=env.WHATSAPP_INBOUND_ALLOWED_RECIPIENTS;
 const allowed=typeof rawAllowed==="string"&&rawAllowed.length<=4096?rawAllowed.split(",").map(x=>x.trim()):[];
 const validAllowed=allowed.length>0&&allowed.every(x=>/^\+[1-9]\d{1,14}$/.test(x));
 const permitted=peer=>!preview||(validAllowed&&allowed.includes("+"+peer));
 for(const entry of payload.entry||[]){
 if(String(entry.id)!==String(env.WHATSAPP_BUSINESS_ACCOUNT_ID)){ignored.add("account_mismatch");continue;}
 for(const change of entry.changes||[]){
 const v=change.value;if(change.field!=="messages"){ignored.add("unsupported_event");continue;}
 if(String(v?.metadata?.phone_number_id)!==String(env.WHATSAPP_PHONE_NUMBER_ID)){ignored.add("phone_mismatch");continue;}
 const phone=String(v.metadata.phone_number_id);
 for(const m of v.messages||[]){
 if(typeof m.id!=="string"||typeof m.from!=="string"||!m.id||!m.from)continue;
 if(!permitted(m.from)){ignored.add("preview_peer_filtered");continue;}
 if(m.type==="text"&&typeof m.text?.body==="string"&&/^[1-9]\d{1,14}$/.test(m.from)&&["stop","unsubscribe","cancel","end","quit","stop all","stop messages","opt out","désabonner","désinscription","arrêt"].includes(m.text.body.normalize("NFC").trim().toLowerCase())){
 statements.push(db.prepare("INSERT OR IGNORE INTO whatsapp_suppressions(phone_number_id,peer_id,source_message_id) VALUES(?,?,?)").bind(phone,m.from,m.id));
 }
 const cid=await digest(JSON.stringify([phone,m.from]));
 const mid=await digest(JSON.stringify([phone,m.id]));
 statements.push(db.prepare("INSERT OR IGNORE INTO supplier_conversations(id,phone_number_id,peer_id) VALUES(?,?,?)").bind(cid,phone,m.from));
 statements.push(db.prepare("INSERT OR IGNORE INTO supplier_messages(id,conversation_id,provider_message_id,direction,message_type,body,provider_timestamp) VALUES(?,?,?,'inbound',?,?,?)").bind(mid,cid,m.id,String(m.type||"unknown"),m.type==="text"&&typeof m.text?.body==="string"?m.text.body:null,String(m.timestamp||"")));
 }
 for(const s of v.statuses||[]){
 if(typeof s.id!=="string"||typeof s.status!=="string"||!s.timestamp)continue;
 if(!permitted(s.recipient_id)){ignored.add("preview_peer_filtered");continue;}
 const correlation=s.biz_opaque_callback_data;
 if(typeof correlation==="string"&&/^solvanta:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(correlation)&&typeof s.recipient_id==="string"&&/^[1-9]\d{1,14}$/.test(s.recipient_id)&&s.id.length<=512&&s.id&&["sent","delivered","read","failed"].includes(s.status)){
 statements.push(db.prepare("UPDATE OR IGNORE whatsapp_dispatches SET provider_message_id=?,state='accepted',updated_at=CURRENT_TIMESTAMP WHERE id=? AND phone_number_id=? AND peer_id=? AND state IN ('pending','unknown') AND provider_message_id IS NULL AND NOT EXISTS(SELECT 1 FROM whatsapp_dispatch_cancellations WHERE dispatch_id=whatsapp_dispatches.id)").bind(s.id,correlation.slice(9),phone,s.recipient_id));
 }
 const error=s.errors?.[0]?.code;const eid=await digest(JSON.stringify([phone,s.id,s.status,String(s.timestamp),error??null]));
 statements.push(db.prepare("INSERT OR IGNORE INTO message_status_events(id,phone_number_id,provider_message_id,status,provider_timestamp,error_code) VALUES(?,?,?,?,?,?)").bind(eid,phone,s.id,s.status,String(s.timestamp),error==null?null:String(error)));
 }
 }}
 for(const event of ignored)diagnostic(event);
 if(statements.length>200){diagnostic("batch_too_large");return reply("Batch too large",413);}
 if(statements.length){statements.push(db.prepare("INSERT OR IGNORE INTO webhook_events(id) VALUES(?)").bind(hex(await crypto.subtle.digest("SHA-256",raw))));await db.batch(statements);diagnostic("persistence_success");}else diagnostic("no_valid_records");
 return reply("OK");
 }catch{diagnostic("persistence_failed");return reply("Temporary failure",503);}
}
