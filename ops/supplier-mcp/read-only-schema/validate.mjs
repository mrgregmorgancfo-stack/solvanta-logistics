import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
const read = name => readFileSync(new URL(name,import.meta.url),'utf8');
const sql = read('expand.sql');
const statements = sql.trim().split(/;\s*/).filter(Boolean);
assert.equal(statements.length,7);
for(const s of statements) assert.match(s,/^CREATE (TABLE|INDEX) [a-z_]+ /);
const source = read('../../../functions/lib/supplier-mcp-tools.js');
const {callSupplierTool,supplierTools} = await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'));
assert.deepEqual(supplierTools.map(t=>t.name).sort(),['supplier_contacts','supplier_get','supplier_search','whatsapp_eligibility','whatsapp_history']);
const db = new DatabaseSync(':memory:');
db.exec('PRAGMA foreign_keys=ON');
assert.equal(db.prepare('PRAGMA foreign_keys').get().foreign_keys,1);
const baseline = process.argv[2] ? readFileSync(process.argv[2],'utf8') : `
 CREATE TABLE staff_users(id TEXT PRIMARY KEY,email TEXT,active INTEGER,role TEXT);
 CREATE TABLE suppliers(id TEXT PRIMARY KEY,company_name TEXT,country TEXT,product_category TEXT);
 CREATE TABLE supplier_contacts(id TEXT PRIMARY KEY,supplier_id TEXT REFERENCES suppliers(id),
 phone_e164 TEXT,whatsapp INTEGER,contact_name TEXT,job_title TEXT,verification_status TEXT,do_not_contact INTEGER);`;
db.exec(baseline);
const id='00000000-0000-4000-8000-000000000001';
db.exec("INSERT INTO suppliers(id,company_name) VALUES('s','Fixture')");
db.prepare("INSERT INTO supplier_contacts(id,supplier_id,phone_e164,whatsapp,do_not_contact) VALUES(?,'s','+15550100000',1,1)").run(id);
const objects=()=>db.prepare("SELECT type,name,sql FROM sqlite_master WHERE sql IS NOT NULL ORDER BY name").all();
const original=objects();
const records=()=>JSON.stringify(['suppliers','supplier_contacts'].map(t=>db.prepare('SELECT * FROM '+t).all()));
const before=records();
const integrity=()=>{
 assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
 assert.equal(db.prepare('PRAGMA quick_check').get().quick_check,'ok');
};
const preflight=()=>db.prepare(read('check.sql').split(';')[0]).all();
db.exec(read('check.sql'));
assert.equal(preflight().length,0);
integrity();
// Model the transaction boundary of D1 batch locally. Never submit BEGIN to D1.
function batch(items){
 db.exec('BEGIN');
 try{for(const item of items) db.exec(item);db.exec('COMMIT')}
 catch(error){db.exec('ROLLBACK');throw error}
}
for(let i=0;i<statements.length;i++){
 const items=statements.slice();
 items.splice(i+1,0,'CREATE TABLE suppliers (conflict TEXT)');
 assert.throws(()=>batch(items),/already exists/);
 assert.deepEqual(objects(),original);
 assert.equal(records(),before);
}
console.log('PASS atomic failure at all seven boundaries');
batch(statements);
assert.equal(preflight().length,7);
assert.equal(objects().length,original.length+7);
assert.deepEqual(objects().filter(x=>original.some(o=>o.name===x.name)),original);
assert.equal(records(),before);
db.exec(read('check.sql'));
db.exec(read('verify.sql'));
assert.deepEqual(Object.values(db.prepare(read('verify.sql').split(';')[0]).get()),[0,0,0,0,0]);
integrity();
const after=objects();
assert.throws(()=>batch(statements),/already exists/);
assert.deepEqual(objects(),after);
if(process.argv[3]){
 const reference=new DatabaseSync(':memory:');
 reference.exec(readFileSync(process.argv[3],'utf8'));
 const normalize=rows=>rows.map(r=>[r.name,r.type,r.sql.replace(/\s+/g,'')]);
 assert.deepEqual(normalize(preflight()),normalize(reference.prepare('SELECT name,type,sql FROM sqlite_master WHERE sql IS NOT NULL ORDER BY name').all()));
 reference.close();
 console.log('PASS preview parity for five tables and two indexes');
}
console.log('PASS baseline preserved, zero new rows, replay rejected');
const adapter={prepare:q=>({bind:(...args)=>({first:()=>db.prepare(q).get(...args),all:()=>({results:db.prepare(q).all(...args)})})})};
const call=(name,channel='42')=>callSupplierTool(adapter,{role:'admin'},name,{id},{phoneNumberId:channel});
const eligible=()=>call('whatsapp_eligibility');
assert.equal((await eligible()).sendAuthorized,false);
assert.equal((await eligible()).record.consent,null);
db.prepare("INSERT INTO supplier_conversations(id,phone_number_id,peer_id,contact_id) VALUES('v','42','15550100000',?)").run(id);
const msg=db.prepare('INSERT INTO supplier_messages(id,conversation_id,provider_message_id,direction,message_type) VALUES(?,?,?,?,?)');
msg.run('m','v','provider','inbound','text');
assert.throws(()=>msg.run('n','v','provider','inbound','text'),/UNIQUE/);
assert.throws(()=>msg.run('n','unknown','new','inbound','text'),/FOREIGN KEY/);
assert.throws(()=>msg.run('n','v','new','bad','text'),/CHECK/);
assert.equal((await call('whatsapp_history')).records.length,1);
assert.equal((await call('whatsapp_history','43')).records.length,0);
const consent=db.prepare("INSERT INTO contact_consents(id,contact_id,channel,state,evidence,recorded_at) VALUES(?,?,'whatsapp',?,'fixture','2026-01-01')");
assert.throws(()=>consent.run('bad',id,'invalid'),/CHECK/);
consent.run('a',id,'granted');
assert.equal((await eligible()).record.consent,'not_granted');
db.prepare("INSERT INTO whatsapp_consent_audit(id,actor_id,contact_id,peer_id,state) VALUES('a','actor',?,'15550100000','granted')").run(id);
assert.equal((await eligible()).record.consent,'granted');
assert.equal((await eligible()).sendAuthorized,false);
consent.run('b',id,'revoked');
assert.equal((await eligible()).record.consent,'not_granted');
db.exec("INSERT INTO whatsapp_suppressions(phone_number_id,peer_id,source_message_id) VALUES('42','15550100000','m')");
const blocked=await eligible();
assert.equal(blocked.record.suppressed,1);
assert.equal(blocked.sendAuthorized,false);
console.log('PASS history isolation, constraints, consent, suppression and outbound denial');
// Rehearse the old supplier-only read path with populated expansion tables left intact.
const snapshot=()=>preflight().filter(x=>x.type==='table').map(x=>db.prepare('SELECT * FROM '+x.name).all());
const populated=snapshot();
assert.equal(db.prepare("SELECT count(*) n FROM suppliers s JOIN supplier_contacts c ON c.supplier_id=s.id WHERE c.id=?").get(id).n,1);
assert.equal(records(),before);
assert.deepEqual(snapshot(),populated);
integrity();
db.close();
console.log('PASS data-preserving application fallback, foreign keys and integrity');
