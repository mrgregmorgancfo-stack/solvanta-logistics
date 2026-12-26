const reply=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{"Content-Type":"application/json","Cache-Control":"no-store"}});
const fail=(error,status=400)=>reply({ok:false,error},status);
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const digest=async s=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(s))),b=>b.toString(16).padStart(2,"0")).join("");
// A signed inbound opt-out is a durable peer-level suppression, independent of contact registration.
const optOutGuard=`NOT EXISTS(SELECT 1 FROM whatsapp_suppressions WHERE phone_number_id=? AND peer_id=?)`;
export async function outbound(request,env,user,path,transport=fetch){
 if(user?.role!=="admin")return fail("Administrator required",403);
 const url=new URL(request.url), method=request.method;
 const db=env.DB, stmt=(sql,...args)=>db.prepare(sql).bind(...args);
 const phone=env.WHATSAPP_PHONE_NUMBER_ID;
 try{
 if(method==="GET"){
  if(!/^\d+$/.test(phone||""))return fail("Not configured",503);
  const contact=url.searchParams.get("contact_id");
  if(!uuid.test(contact||""))return fail("Contact required");
  const c=await stmt("SELECT phone_e164 FROM supplier_contacts WHERE id=?",contact).first();
  if(!c)return fail("Contact not found",404);
  const peer=c.phone_e164.slice(1);
  const queries={
   "whatsapp/conversations":["SELECT * FROM supplier_conversations WHERE phone_number_id=? AND peer_id=? LIMIT 1",phone,peer],
   "whatsapp/messages":["SELECT m.* FROM supplier_messages m JOIN supplier_conversations c ON c.id=m.conversation_id WHERE c.phone_number_id=? AND c.peer_id=? ORDER BY m.created_at DESC,m.id DESC LIMIT 100",phone,peer],
   "whatsapp/dispatches":[`SELECT d.*, CASE
 WHEN EXISTS(SELECT 1 FROM whatsapp_dispatch_cancellations x WHERE x.dispatch_id=d.id) THEN 'cancelled'
 WHEN EXISTS(SELECT 1 FROM message_status_events s WHERE s.phone_number_id=d.phone_number_id AND s.provider_message_id=d.provider_message_id AND s.status='read') THEN 'read'
 WHEN EXISTS(SELECT 1 FROM message_status_events s WHERE s.phone_number_id=d.phone_number_id AND s.provider_message_id=d.provider_message_id AND s.status='delivered') THEN 'delivered'
 WHEN EXISTS(SELECT 1 FROM message_status_events s WHERE s.phone_number_id=d.phone_number_id AND s.provider_message_id=d.provider_message_id AND s.status='failed') THEN 'failed'
 WHEN EXISTS(SELECT 1 FROM message_status_events s WHERE s.phone_number_id=d.phone_number_id AND s.provider_message_id=d.provider_message_id AND s.status='sent') THEN 'sent'
 WHEN d.state='pending' AND d.created_at<datetime('now','-2 minutes') THEN 'unknown'
 ELSE d.state END AS delivery_state
 FROM whatsapp_dispatches d WHERE d.phone_number_id=? AND d.contact_id=? AND d.peer_id=? ORDER BY d.created_at DESC,d.id DESC LIMIT 100`,phone,contact,peer]
  };
  if(!Object.hasOwn(queries,path))return fail("Not found",404);
  return reply({records:(await stmt(...queries[path]).all()).results||[]});
 }
 if(method!=="POST")return fail("Method not allowed",405);
 if(request.headers.get("Origin")!==url.origin)return fail("Origin rejected",403);
 if(!/^application\/json(?:;|$)/i.test(request.headers.get("Content-Type")||""))return fail("JSON required",415);
 const reader=request.body?.getReader();if(!reader)return fail("Body required");
 let size=0;const chunks=[];while(true){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>16384){await reader.cancel();return fail("Body too large",413);}chunks.push(value);}
 let b;try{b=JSON.parse(await new Blob(chunks).text());}catch{return fail("Invalid JSON");}
 if(!b||!uuid.test(b.contact_id||""))return fail("Contact required");
 const c=await stmt("SELECT id,phone_e164,whatsapp,do_not_contact FROM supplier_contacts WHERE id=?",b.contact_id).first();
 if(!c||!/^\+[1-9]\d{1,14}$/.test(c.phone_e164))return fail("Contact unavailable",404);
 const peer=c.phone_e164.slice(1);
 if(path==="whatsapp/consents"){
  if(!["granted","revoked"].includes(b.state)||typeof b.evidence!=="string"||!b.evidence.trim()||b.evidence.length>2000)return fail("Consent evidence required");
  if(b.state==="granted"&&(c.do_not_contact||!c.whatsapp))return fail("Contact blocked",403);
  if(b.state==="granted"&&(!/^\d+$/.test(phone||"")||!await stmt("SELECT 1 AS permitted WHERE "+optOutGuard,phone,peer).first()))return fail("Recipient opted out or configuration unavailable",403);
  const id=crypto.randomUUID();
  await db.batch([stmt("INSERT INTO contact_consents(id,contact_id,channel,state,evidence) VALUES(?,?,'whatsapp',?,?)",id,c.id,b.state,b.evidence),stmt("INSERT INTO whatsapp_consent_audit(id,actor_id,contact_id,peer_id,state) VALUES(?,?,?,?,?)",id,user.id,c.id,peer,b.state)]);
  return reply({ok:true,id},201);
 }
 if(path!=="whatsapp/send")return fail("Not found",404);
 if(env.WHATSAPP_OUTBOUND_ENABLED!=="true"||!env.WHATSAPP_ACCESS_TOKEN||!/^\d+$/.test(phone||"")||!/^v\d+\.\d+$/.test(env.WHATSAPP_GRAPH_VERSION||""))return fail("Outbound disabled or unconfigured",503);
 const allowlist=env.WHATSAPP_OUTBOUND_ALLOWED_RECIPIENTS;
 if(typeof allowlist!=="string"||!allowlist.trim()||allowlist.length>4096)return fail("Recipient allowlist unconfigured",503);
 const allowed=allowlist.split(",").map(value=>value.trim());
 if(allowed.some(value=>!/^\+[1-9]\d{1,14}$/.test(value)))return fail("Recipient allowlist unconfigured",503);
 if(!allowed.includes(c.phone_e164))return fail("Recipient not authorized",403);
 if(b.approved!==true||!uuid.test(b.dispatch_id||"")||typeof b.text!=="string"||!b.text.trim()||b.text.length>4096)return fail("Approval, dispatch ID and text required");
 if(c.do_not_contact||!c.whatsapp)return fail("Contact blocked",403);
 const consent=await stmt("SELECT cc.state,a.peer_id FROM contact_consents cc LEFT JOIN whatsapp_consent_audit a ON a.id=cc.id WHERE cc.contact_id=? AND cc.channel='whatsapp' ORDER BY cc.recorded_at DESC,CASE cc.state WHEN 'revoked' THEN 0 ELSE 1 END,cc.id DESC LIMIT 1",c.id).first();
 if(consent?.state!=="granted"||consent.peer_id!==peer)return fail("Consent required",403);
 const now=Math.floor(Date.now()/1000);
 const conversation=await stmt("SELECT c.id FROM supplier_conversations c WHERE c.phone_number_id=? AND c.peer_id=? AND EXISTS(SELECT 1 FROM supplier_messages m WHERE m.conversation_id=c.id AND m.direction='inbound' AND m.provider_timestamp NOT GLOB '*[^0-9]*' AND CAST(m.provider_timestamp AS INTEGER) BETWEEN ? AND ?) ",phone,peer,now-86340,now).first();
 if(!conversation)return fail("Service window closed",403);
 const hash=await digest(b.text);
 const authorizationGuard=`EXISTS(SELECT 1 FROM supplier_contacts sc WHERE sc.id=? AND sc.phone_e164=? AND sc.whatsapp=1 AND sc.do_not_contact=0)
 AND EXISTS(SELECT 1 FROM contact_consents cc JOIN whatsapp_consent_audit a ON a.id=cc.id WHERE cc.id=(SELECT latest.id FROM contact_consents latest WHERE latest.contact_id=? AND latest.channel='whatsapp' ORDER BY latest.recorded_at DESC,CASE latest.state WHEN 'revoked' THEN 0 ELSE 1 END,latest.id DESC LIMIT 1) AND cc.state='granted' AND a.state='granted' AND a.contact_id=cc.contact_id AND a.peer_id=?) AND ${optOutGuard}`;
 const authorizationArgs=[c.id,c.phone_e164,c.id,peer,phone,peer];
 const authorized=()=>stmt("SELECT 1 AS authorized WHERE "+authorizationGuard,...authorizationArgs).first();
 // Reserve and enforce all rolling limits in one atomic SQLite write.
 const reserved=await stmt(`INSERT OR IGNORE INTO whatsapp_dispatches(id,actor_id,contact_id,phone_number_id,peer_id,body_hash,state)
 SELECT ?,?,?,?,?,?,'pending'
 WHERE ${authorizationGuard}
 AND (SELECT COUNT(*) FROM whatsapp_dispatches WHERE phone_number_id=? AND peer_id=? AND created_at>=datetime('now','-60 seconds'))<1
 AND (SELECT COUNT(*) FROM whatsapp_dispatches WHERE actor_id=? AND created_at>=datetime('now','-1 hour'))<10
 AND (SELECT COUNT(*) FROM whatsapp_dispatches WHERE phone_number_id=? AND created_at>=datetime('now','-1 day'))<50`,
 b.dispatch_id,user.id,c.id,phone,peer,hash,...authorizationArgs,phone,peer,user.id,phone).run();
 if(!reserved.meta.changes){
  const existing=await stmt("SELECT id FROM whatsapp_dispatches WHERE id=?",b.dispatch_id).first();
  if(existing)return fail("Dispatch already reserved; do not retry",409);
  if(!await authorized())return fail("Contact authorization changed",403);
  return fail("Dispatch rate limit reached",429);
 }
 // Retain a blocked reservation as a conservative no-retry record.
 if(!await authorized()){
  await stmt("INSERT OR IGNORE INTO whatsapp_dispatch_cancellations(dispatch_id,reason) VALUES(?,?)",b.dispatch_id,"authorization_changed").run();
  return fail("Contact authorization changed; dispatch not sent",403);
 }
 try{
 const res=await transport("https://graph.facebook.com/"+env.WHATSAPP_GRAPH_VERSION+"/"+phone+"/messages",{method:"POST",redirect:"error",signal:AbortSignal.timeout(15000),headers:{"Authorization":"Bearer "+env.WHATSAPP_ACCESS_TOKEN,"Content-Type":"application/json"},body:JSON.stringify({messaging_product:"whatsapp",recipient_type:"individual",biz_opaque_callback_data:"solvanta:"+b.dispatch_id,to:peer,type:"text",text:{body:b.text}})});
 const data=await res.json();
 const provider=data?.messages?.[0]?.id;
 if(!res.ok||typeof provider!=="string"||!provider||provider.length>512)throw Error("Provider response uncertain");
 const persisted=await db.batch([stmt("UPDATE whatsapp_dispatches SET state='accepted',provider_message_id=?,updated_at=CURRENT_TIMESTAMP WHERE id=? AND (provider_message_id IS NULL OR provider_message_id=?)",provider,b.dispatch_id,provider),stmt("INSERT INTO supplier_messages(id,conversation_id,provider_message_id,direction,message_type,body) SELECT ?,?,?,'outbound','text',? WHERE EXISTS(SELECT 1 FROM whatsapp_dispatches WHERE id=? AND provider_message_id=? AND state='accepted')",crypto.randomUUID(),conversation.id,provider,b.text,b.dispatch_id,provider)]);
 if(persisted[0]?.meta?.changes!==1||persisted[1]?.meta?.changes!==1)throw Error("Dispatch correlation conflict");
 return reply({ok:true,state:"accepted",dispatch_id:b.dispatch_id,provider_message_id:provider},201);
 }catch{await stmt("UPDATE whatsapp_dispatches SET state='unknown',updated_at=CURRENT_TIMESTAMP WHERE id=? AND state='pending'",b.dispatch_id).run();return fail("Dispatch outcome uncertain; reconcile before retrying",502);}
 }catch{console.warn("whatsapp_outbound_operation_failed");return fail("Operation failed; check dispatch before retrying",503);}
}
