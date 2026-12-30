import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {onRequest} from '../functions/api/[[path]].js';
const db=new DatabaseSync(':memory:');
for(const f of ['schema.sql','migrations/001_whatsapp.sql','ops/portal/preview.sql','ops/portal/contacts.sql','ops/portal/login.sql','ops/portal/exchange.sql']) db.exec(readFileSync(f,'utf8'));
db.exec(`INSERT INTO staff_users VALUES ('a','admin@example.invalid','admin','','',1,'now'),('s','staff@example.invalid','staff','','',1,'now');
INSERT INTO suppliers(id,company_name) VALUES ('x','Fixture');
INSERT INTO supplier_contacts(supplier_id,phone_e164,verification_status,do_not_contact) VALUES ('x','1','verified',0),('x','2','unverified',0),('x','3','verified',1);`);
const env={SESSION_SECRET:'test'.repeat(10), DB:{prepare(sql){
 const st=db.prepare(sql);
 return {all:()=>({results:st.all()}),first:()=>st.get(),bind(...a){return {first:()=>st.get(...a),all:()=>({results:st.all(...a)}),run:()=>({meta:st.run(...a)})}}};
}}};
const host='https://platform-preview.solvanta-logistics.pages.dev';
const admin='qa-admin@example.invalid',email='qa-supplier@example.invalid',password=crypto.randomUUID();
db.exec("DELETE FROM staff_users; INSERT INTO suppliers(id,company_name,procurement_status) VALUES('qa','Synthetic supplier','approved'); INSERT INTO supplier_contacts(supplier_id,phone_e164,email,verification_status) VALUES('qa','5','qa-supplier@example.invalid','verified')");
env.PREVIEW_BOOTSTRAP_ADMIN_EMAIL=admin;
env.PREVIEW_BOOTSTRAP_ADMIN_PASSWORD=crypto.randomUUID();
async function request(path,data,cookie='',status=200){
 const req=new Request(host+'/api/'+path,{method:data?'POST':'GET',headers:{Origin:host,Cookie:cookie,'Content-Type':'application/json'},body:data?JSON.stringify(data):undefined});
 const res=await onRequest({request:req,env});assert.equal(res.status,status,path);return res
}
test('real credential flow from preview bootstrap to supplier bid and admin inbox',async()=>{
 const login=await request('auth/login',{email:admin,password:env.PREVIEW_BOOTSTRAP_ADMIN_PASSWORD});
 const ac=login.headers.get('set-cookie').split(';')[0];
 for(const path of ['auth/me','staff','shipments','procurement?view=Dashboard'])await request(path,null,ac);
 const invite=await request('partner/invite',{email,supplier_id:'qa'},ac,201);
 await request('partner/activate',{email,password,code:(await invite.json()).code});
 const partner=await request('partner/login',{email,password});
 const pc=partner.headers.get('set-cookie').split(';')[0];
 await request('partner/me',null,pc);
 await request('staff',null,pc,401);
 await request('partner/me',null,ac,401);
 await request('procurement?view=RFQ',{title:'Test shipment',supplier_id:'qa',quantity:'50',unit:'boxes',kind:'RFQ',state:'Shared RFQ'},ac,201);
 const board=await (await request('partner/board',null,pc)).json();
 assert.equal(board.requests.length,1);
 await request('partner/quote',{id:board.requests[0].id,revision:1,price:'10',currency:'USD',freight:'20',lead:'2 days',terms:'FOB'},pc,201);
 const inbox=await (await request('partner/inbox',null,ac)).json();assert.equal(inbox.items.length,1);
 await request('partner/logout',{},pc);await request('partner/board',null,pc,401);
 await request('auth/logout',{},ac)
})
