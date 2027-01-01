import { DatabaseSync } from 'node:sqlite';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {liveProjectionSchema,refreshLiveContacts,liveContactDb} from '../functions/lib/live-contact-db.js';
import {directorySummarySql} from '../functions/lib/all-contacts.js';
const schema=readFileSync('schema.sql','utf8');
function fixture(){const db=new DatabaseSync(':memory:');db.exec(schema);const api={prepare(sql){let args=[];const stmt=db.prepare(sql);const q={bind(...a){args=a;return q},all(){return {results:stmt.all(...args)}},first(){return stmt.get(...args)},run(){return stmt.run(...args)}};return q},batch(statements){db.exec('BEGIN');try{for(const s of statements)s.run();db.exec('COMMIT')}catch(e){db.exec('ROLLBACK');throw e}}};return {db,api};}
test('live contacts reconcile, deduplicate and preserve restrictions across databases',async()=>{
const operations=fixture(),bulk=fixture();
operations.db.exec("INSERT INTO suppliers(id,company_name,general_email) VALUES ('production','Live','sales@example.invalid'); INSERT INTO supplier_contacts(supplier_id,email,verification_status,do_not_contact,phone_e164) VALUES ('production','same@example.invalid','verified',0,'1'),('production','new@example.invalid','verified',0,'2')");
bulk.db.exec("CREATE TABLE preview_intake(email TEXT, restricted INTEGER,evidence TEXT);INSERT INTO preview_intake VALUES ('same@example.invalid',1,'syntax_checked'),('bulk@example.invalid',0,'syntax_checked');"+liveProjectionSchema);
await refreshLiveContacts(operations.api,bulk.api);
const summary=()=>liveContactDb(bulk.api).prepare(directorySummarySql).first();
assert.deepEqual({...summary()},{AllContacts:4,Verified:1,Unverified:2,Restricted:1});
await refreshLiveContacts(operations.api,bulk.api);
assert.equal(summary().AllContacts,4);
operations.db.exec("UPDATE supplier_contacts SET do_not_contact=1 WHERE email='new@example.invalid'");
await refreshLiveContacts(operations.api,bulk.api);
assert.equal(summary().Restricted,2);assert.equal(operations.db.prepare('SELECT count(*) AS n FROM supplier_contacts').get().n,2);assert.equal(bulk.db.prepare('SELECT count(*) AS n FROM preview_intake').get().n,2);
});
