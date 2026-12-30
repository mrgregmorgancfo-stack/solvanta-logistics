import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { createHmac } from 'node:crypto';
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
test('separate lists and restricted contacts kept separate',async()=>{
 for(const v of ['Verified','Unverified','Restricted']){
 const r=await call(v);assert.equal(r.total,1);assert.equal(r.rows[0].phone_e164,({Verified:'1',Unverified:'2',Restricted:'3'})[v]);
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
test('partner access is separate, requires approval and expires on disable',async()=>{
 const email='partner@example.invalid',password='Example only, 1234';
 const base={email,supplier_id:'x'};
 const signed=Buffer.from(JSON.stringify({sub:'a',exp:Date.now()/1000+600})).toString('base64url');
 const admin='solvanta_session='+signed+'.'+createHmac('sha256',env.SESSION_SECRET).update(signed).digest('base64url');
 async function partner(action,body,cookie=''){
  const request=new Request(host+'/api/partner/'+action,{method:body?'POST':'GET',headers:{Origin:host,Cookie:cookie,'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined});
  return onRequest({request,env});
 }
 assert.equal((await partner('invite',base,admin)).status,403);
 db.exec("INSERT INTO suppliers(id,company_name,procurement_status) VALUES ('z','Synthetic','approved'); INSERT INTO supplier_contacts(supplier_id,phone_e164,email,verification_status) VALUES ('z','4','partner@example.invalid','verified')");
 base.supplier_id='z';
 assert.equal((await partner('invite',base)).status,403);
 const invitation=await partner('invite',base,admin);
 assert.equal(invitation.status,201);
 const {code}=await invitation.json();
 assert.equal((await partner('activate',{code,email,password})).status,200);
 assert.equal((await partner('activate',{code,email,password})).status,401);
 const login=await partner('login',{email,password});
 assert.equal(login.status,200);
 const cookie=login.headers.get('Set-Cookie').split(';')[0];
 assert.equal((await partner('me',null,admin)).status,401);
 const draft={title:'Gloves',supplier_id:'z',quantity:'10',unit:'boxes',notes:'Private',kind:'RFQ',state:'Shared RFQ'};
 const rfq=await call('RFQ',draft);
 assert.equal(rfq.status,201);
 const other=await call('RFQ',{...draft,supplier_id:'x'});
 const expired=await call('RFQ',{...draft,date:'2000-01-01'});
 await call('Order',{...draft,kind:'Order',state:'Shared order',price:'15',currency:'USD'});
 await call('Order',{...draft,kind:'Order',state:'Draft',price:'12',currency:'USD'});
 const board=await (await partner('board',null,cookie)).json();
 assert.equal(board.requests.length,3);
 assert.ok(!JSON.stringify(board).includes('Private'));
 const bid={id:rfq.id,revision:1,price:'2',currency:'USD',freight:'10',lead:'5 days',terms:'FOB'};
 for(const id of [other.id,expired.id])assert.equal((await partner('quote',{...bid,id},cookie)).status,409);
 assert.equal((await partner('quote',bid,cookie)).status,201);
 assert.equal((await partner('quote',bid,cookie)).status,409);
 assert.equal((await partner('inbox',null,cookie)).status,401);
 const upload=body=>onRequest({request:new Request(host+'/api/partner/upload?title=Tools',{method:'POST',headers:{Origin:host,Cookie:cookie,'Content-Type':'application/pdf','Content-Length':String(body.length)},body}),env});
 assert.equal((await upload('invalid')).status,400);
 const pdf='%PDF-1.5\n%%EOF';
 const file=await (await upload(pdf)).json();
 assert.equal(await (await partner('file?id='+file.id,null,cookie)).text(),pdf);
 assert.equal(await (await partner('admin-file?id='+file.id,null,admin)).text(),pdf);
 db.exec("INSERT INTO preview_responses(id,supplier_id,title,author,pdf) VALUES ('other','x','Test','test',x'00')");
 assert.equal((await partner('file?id=other',null,cookie)).status,404);
 assert.equal((await (await partner('inbox',null,admin)).json()).items.length,3);
 assert.equal((await (await partner('me',null,cookie)).json()).company_name,'Synthetic');
 assert.equal((await onRequest({request:new Request(host+'/api/procurement',{headers:{Cookie:cookie}}),env})).status,401);
 assert.equal((await partner('disable',base,admin)).status,200);
 assert.equal((await partner('me',null,cookie)).status,401);
});

test('staff password login, session, admin-only provider probe and logout',async()=>{
 const {pbkdf2Sync,randomBytes}=await import('node:crypto');
 const salt=randomBytes(16),password=randomBytes(20).toString('hex'),email='admin@example.invalid';
 db.prepare("UPDATE staff_users SET password_salt=?,password_hash=? WHERE id='a'").run(salt.toString('base64url'),pbkdf2Sync(password,salt,100000,32,'sha256').toString('base64url'));
 db.exec(readFileSync('ops/portal/platform.sql','utf8'));
 const origin='https://platform-preview.solvanta-logistics.pages.dev';
 const req=(path,body,cookie='')=>onRequest({env,request:new Request(origin+'/api/'+path,{method:body?'POST':'GET',headers:{Origin:origin,Cookie:cookie,'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined})});
 assert.equal((await req('auth/login',{email,password:'incorrect'})).status,401);
 const res=await req('auth/login',{email,password});assert.equal(res.status,200);
 const cookie=res.headers.get('set-cookie').split(';')[0];
 assert.equal((await (await req('auth/me',null,cookie)).json()).user.role,'admin');
 assert.equal((await req('desk',{action:'probe'})).status,403);
 assert.equal((await req('desk',{action:'probe'},cookie)).status,200);
 assert.equal((await req('desk',{action:'dispatch'},cookie)).status,200);
 assert.match((await req('auth/logout',{},cookie)).headers.get('set-cookie'),/Max-Age=0/i)
});
const entry='https://platform-preview.solvanta-logistics.pages.dev';
const hit=(path,body,cookie='')=>onRequest({env,request:new Request(entry+'/api/'+path,{method:body?'POST':'GET',headers:{Origin:entry,Cookie:cookie,'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined})});
const fixture={email:'partner@example.invalid',password:'Example only, 1234'};
const login=async()=>{let r=await hit('partner/login',fixture);assert.equal(r.status,200);return r.headers.get('set-cookie').split(';')[0]};
test('supplier logout invalidates server session',async()=>{
 db.exec('UPDATE preview_supplier_access SET disabled=0');
 const c=await login();assert.equal((await hit('partner/logout',{},c)).status,200);
 assert.equal((await hit('partner/me',null,c)).status,401)
});
test('expired supplier session cannot access shared RFQs',async()=>{
 const c=await login();db.exec('UPDATE preview_supplier_access SET expires=0');
 assert.equal((await hit('partner/board',null,c)).status,401)
});
test('supplier cannot access dispatch, provider diagnostics or Zoho action',async()=>{
 const c=await login();for(const action of ['dispatch','probe','draft'])assert.equal((await hit('desk',{action},c)).status,403)
});
test('supplier disabled after login loses access immediately',async()=>{
 const c=await login();db.exec('UPDATE preview_supplier_access SET disabled=1');
 assert.equal((await hit('partner/me',null,c)).status,401)
});
test('suspended administrator denied dashboard',async()=>{
 db.exec("UPDATE staff_users SET active=0 WHERE id='a'");assert.equal((await call('Dashboard')).status,401)
});
