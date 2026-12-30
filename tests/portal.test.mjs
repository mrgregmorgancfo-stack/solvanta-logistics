import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { createHmac } from 'node:crypto';
import test from 'node:test';
import assert from 'node:assert/strict';
import {onRequest} from '../functions/api/[[path]].js';
const db=new DatabaseSync(':memory:');
for(const f of ['schema.sql','migrations/001_whatsapp.sql','ops/portal/preview.sql','ops/portal/preview.sql']) db.exec(readFileSync(f,'utf8'));
db.exec(`INSERT INTO staff_users VALUES ('a','admin@example.invalid','admin','','',1,'now'),('s','staff@example.invalid','staff','','',1,'now');
INSERT INTO suppliers(id,company_name) VALUES ('x','Fixture');
INSERT INTO supplier_contacts(supplier_id,phone_e164,verification_status,do_not_contact) VALUES ('x','1','verified',0),('x','2','unverified',0),('x','3','verified',1);`);
const env={SESSION_SECRET:'test'.repeat(10), DB:{prepare(sql){
 const st=db.prepare(sql);
 return {first:()=>st.get(),bind(...a){return {first:()=>st.get(...a),all:()=>({results:st.all(...a)}),run:()=>({meta:st.run(...a)})}}};
}}};
const host='https://preview.solvanta-logistics.pages.dev';
async function call(view,body,sub='a',base=host,origin=host){
 const payload=Buffer.from(JSON.stringify({sub,exp:Date.now()/1000+600})).toString('base64url');
 const sig=createHmac('sha256',env.SESSION_SECRET).update(payload).digest('base64url');
 const request=new Request(base+'/api/procurement?view='+view,{method:body?'POST':'GET',headers:{Cookie:sub?'solvanta_session='+payload+'.'+sig:'',Origin:origin,'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined});
 const r=await onRequest({request,env});
 return {status:r.status,...await r.json()};
}
test('signed active admin on preview only',async()=>{
 assert.equal((await call('Dashboard',null,'')).status,401);
 assert.equal((await call('Dashboard',null,'s')).status,403);
 assert.equal((await call('Dashboard',null,'a','https://solvantalogistics.com')).status,403);
 assert.equal((await call('RFQ',{},'a',host,'https://other.invalid')).status,403);
});
test('separate lists and suppress contact channels',async()=>{
 for(const v of ['Verified','Unverified','Restricted']){
 const r=await call(v);assert.equal(r.total,1);assert.equal(r.rows[0].phone_e164,({Verified:'1',Unverified:'2'})[v]);
 }
});
const item={title:'Gloves',supplier_id:'x',quantity:'200',unit:'pairs',price:'4.50',currency:'USD',channel:'Email',notes:'Draft',link:'https://example.invalid'};
test('five workflows, revision consistency and audit',async()=>{
 for(const [kind,state] of Object.entries({RFQ:'Open',Order:'Draft',Quotation:'Received',Communication:'Draft',Catalogue:'Current'})){
 const b={...item,kind,state};
 const {id,revision,status}=await call(kind,b);assert.equal(status,201);
 assert.equal((await call(kind,{...b,id,revision,title:'Updated'})).revision,2);
 assert.equal((await call(kind,{...b,id,revision})).status,409);
 assert.equal((await call(kind)).total,1);
 assert.equal((await call(kind,{...b,state:'approved'})).status,400);
 }
 assert.equal((await call('Audit')).total,10);
 assert.equal((await call('Dashboard')).stats.RFQ,1);
 for(const v of ['History','Reports','Staff','Suppliers']) assert.equal((await call(v)).status,200);
});
test('reject unsafe link, unknown supplier and invalid prices',async()=>{
 for(const x of [{kind:'Catalogue',state:'Current',link:'javascript:alert(1)'},{kind:'RFQ',state:'Open',supplier_id:'missing'},{kind:'Order',state:'Draft',price:'-1'}])assert.equal((await call('Dashboard',{...item,...x})).status,400);
});
