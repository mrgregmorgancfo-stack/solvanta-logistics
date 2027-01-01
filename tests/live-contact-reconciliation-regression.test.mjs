import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {liveProjectionSchema,refreshLiveContacts} from '../functions/lib/live-contact-db.js';
function fixture(){
 const schema="CREATE TABLE supplier_directory(contact_id TEXT PRIMARY KEY,email TEXT,company_name TEXT,country TEXT,product_category TEXT,contact_name TEXT,job_title TEXT,phone_e164 TEXT,verification_status TEXT,do_not_contact INTEGER); CREATE TABLE suppliers(id TEXT PRIMARY KEY,general_email TEXT,company_name TEXT,country TEXT,product_category TEXT);";
 const o=new DatabaseSync(':memory:'),c=new DatabaseSync(':memory:');
 o.exec(schema);c.exec(schema+liveProjectionSchema);
 const seed="INSERT INTO supplier_directory VALUES ('a','valid@example.test','Firm',NULL,NULL,NULL,NULL,NULL,'verified',0); INSERT INTO suppliers VALUES ('b','sales@example.test','Company',NULL,NULL);";
 o.exec(seed);
 c.exec("INSERT INTO live_supplier_directory_projection SELECT * FROM (SELECT 'a' contact_id,'valid@example.test' email,'Firm' company_name,NULL country,NULL product_category,NULL contact_name,NULL job_title,NULL phone_e164,'verified' verification_status,0 do_not_contact); INSERT INTO live_supplier_email_projection VALUES('b','sales@example.test','Company',NULL,NULL); INSERT INTO live_contact_projection_state VALUES(1,'legacy-order-digest');");
 const calls={batch:0};
 function wrap(db){return {prepare(sql){return {sql,args:[],first:async()=>db.prepare(sql).get(),bind(...args){return {sql,args,first:async()=>db.prepare(sql).get(...args),run:async()=>db.prepare(sql).run(...args)}}}},async batch(stmts){calls.batch++;db.exec('BEGIN');try{for(const s of stmts)db.prepare(s.sql).run(...s.args);db.exec('COMMIT')}catch(e){db.exec('ROLLBACK');throw e}}}}
 return {o,c,calls,ops:wrap(o),contacts:wrap(c)};
}
test('identical authoritative snapshot does not rebuild even if previous digest differs',async()=>{
 const {ops,contacts,calls}=fixture();await refreshLiveContacts(ops,contacts);assert.equal(calls.batch,0);
});
test('changed suppression is reflected atomically and verified',async()=>{
 const {ops,contacts,calls,o,c}=fixture();
 o.exec("UPDATE supplier_directory SET do_not_contact=1 WHERE contact_id='a'; DELETE FROM suppliers WHERE id='b';");
 await refreshLiveContacts(ops,contacts);assert.equal(calls.batch,1);assert.equal(c.prepare("SELECT do_not_contact FROM live_supplier_directory_projection WHERE contact_id='a'").get().do_not_contact,1);
 assert.equal(c.prepare("SELECT count(*) n FROM live_supplier_email_projection").get().n,0);
 await refreshLiveContacts(ops,contacts);assert.equal(calls.batch,1);
});
test('persistent source read errors fail closed and reveal only stage',async()=>{
 const {contacts,calls}=fixture();
 await assert.rejects(()=>refreshLiveContacts({prepare(){throw new Error('sensitive internal detail')}},contacts),e=>e.stage==='source-read'&&e.message==='Contact reconciliation failed: source-read');
 assert.equal(calls.batch,0);
});
test('transient source read error is retried',async()=>{
 const {ops,contacts,calls}=fixture();let n=0;
 const flaky={prepare(sql){if(n++===0)throw new Error('temporary');return ops.prepare(sql)}};
 await refreshLiveContacts(flaky,contacts);assert.equal(calls.batch,0);
});
