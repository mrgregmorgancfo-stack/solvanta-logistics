// Internal tool dispatcher. Not a public MCP endpoint. Caller must authenticate.
export const supplierTools=[
 {name:"supplier_search",description:"Search supplier companies",inputSchema:{type:"object",properties:{query:{type:"string",maxLength:100}},required:["query"],additionalProperties:false}},
 {name:"supplier_get",description:"Retrieve supplier company details",inputSchema:{type:"object",properties:{id:{type:"string",format:"uuid"}},required:["id"],additionalProperties:false}},
 {name:"supplier_contacts",description:"List supplier contact eligibility metadata",inputSchema:{type:"object",properties:{id:{type:"string",format:"uuid"}},required:["id"],additionalProperties:false}},
 {name:"whatsapp_eligibility",description:"Inspect contact consent and suppression without sending",inputSchema:{type:"object",properties:{id:{type:"string",format:"uuid"}},required:["id"],additionalProperties:false}},
 {name:"whatsapp_history",description:"Retrieve recent WhatsApp message metadata for a contact",inputSchema:{type:"object",properties:{id:{type:"string",format:"uuid"}},required:["id"],additionalProperties:false}}
];
export async function callSupplierTool(db,user,name,args,config={}){
 if(user?.role!=="admin")throw Error("Administrator required");
 if(!args||typeof args!=="object"||Array.isArray(args))throw Error("Invalid arguments");
 const columns="id,company_name,country,product_category";
 if(name==="supplier_search"){
  if(Object.keys(args).length!==1||typeof args.query!=="string"||!args.query.trim()||args.query.length>100)throw Error("Invalid query");
  const pattern="%"+args.query.trim().replace(/[\\%_]/g,x=>"\\"+x)+"%";
  const result=await db.prepare("SELECT "+columns+" FROM suppliers WHERE company_name LIKE ? ESCAPE '\\' ORDER BY company_name,id LIMIT 25").bind(pattern).all();
  return {records:result.results||[]};
 }
 if(name==="supplier_get"||name==="supplier_contacts"||name==="whatsapp_eligibility"||name==="whatsapp_history"){
  if(Object.keys(args).length!==1||typeof args.id!=="string"||!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(args.id))throw Error("Invalid supplier ID");
  if(name==="whatsapp_history"){
   if(!/^\d+$/.test(config.phoneNumberId||""))throw Error("WhatsApp configuration unavailable");
   const result=await db.prepare("SELECT m.id,m.direction,m.message_type,m.created_at FROM supplier_messages m JOIN supplier_conversations v ON v.id=m.conversation_id JOIN supplier_contacts c ON c.phone_e164='+'||v.peer_id WHERE (v.contact_id=c.id OR (v.contact_id IS NULL AND NOT EXISTS(SELECT 1 FROM supplier_contacts other WHERE other.phone_e164=c.phone_e164 AND other.id<>c.id))) AND c.id=? AND v.phone_number_id=? ORDER BY m.created_at DESC,m.id DESC LIMIT 25").bind(args.id,config.phoneNumberId).all();
   return {records:result.results||[]};
  }
  if(name==="whatsapp_eligibility"){
   if(!/^\d+$/.test(config.phoneNumberId||""))throw Error("WhatsApp configuration unavailable");
   const record=await db.prepare(`SELECT c.id,c.whatsapp,c.do_not_contact,CASE WHEN EXISTS(SELECT 1 FROM whatsapp_suppressions s WHERE s.phone_number_id=? AND s.peer_id=substr(c.phone_e164,2)) THEN 1 ELSE 0 END AS suppressed, (SELECT CASE WHEN a.peer_id=substr(c.phone_e164,2) AND a.state='granted' AND a.contact_id=c.id AND cc.state='granted' THEN 'granted' ELSE 'not_granted' END FROM contact_consents cc LEFT JOIN whatsapp_consent_audit a ON a.id=cc.id WHERE cc.contact_id=c.id AND cc.channel='whatsapp' ORDER BY cc.recorded_at DESC,CASE cc.state WHEN 'revoked' THEN 0 ELSE 1 END,cc.id DESC LIMIT 1) AS consent FROM supplier_contacts c WHERE c.id=?`).bind(config.phoneNumberId,args.id).first();
   return {record:record||null,sendAuthorized:false};
  }
  if(name==="supplier_contacts"){const result=await db.prepare("SELECT id,supplier_id,contact_name,job_title,whatsapp,verification_status,do_not_contact FROM supplier_contacts WHERE supplier_id=? ORDER BY contact_name,id LIMIT 25").bind(args.id).all();return {records:result.results||[]};}
  return {supplier:await db.prepare("SELECT "+columns+" FROM suppliers WHERE id=?").bind(args.id).first()||null};
 }
 throw Error("Unknown tool");
}
