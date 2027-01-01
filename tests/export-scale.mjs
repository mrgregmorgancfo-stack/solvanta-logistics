// Standalone stress test: node tests/export-scale.mjs [row count]
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {allContacts,directorySummarySql} from '../functions/lib/all-contacts.js';
const n=Number(process.argv[2]||3302549);
const sql=new DatabaseSync(':memory:');
sql.exec(`
 CREATE TABLE suppliers(id TEXT PRIMARY KEY,company_name TEXT,country TEXT,product_category TEXT,general_email TEXT);
 CREATE TABLE supplier_directory(contact_id TEXT PRIMARY KEY,email TEXT,company_name TEXT,contact_name TEXT,job_title TEXT,country TEXT,product_category TEXT,phone_e164 TEXT,verification_status TEXT,do_not_contact INTEGER);
 CREATE TABLE preview_intake(email TEXT PRIMARY KEY COLLATE NOCASE,company TEXT,country TEXT,contact_name TEXT,job_title TEXT,phone TEXT,evidence TEXT,restricted INTEGER,source TEXT);
 WITH RECURSIVE n(x) AS (VALUES(1) UNION ALL SELECT x+1 FROM n WHERE x<${n}) INSERT INTO preview_intake SELECT printf('email%07d@factory.test',x),'Fixture','China',NULL,NULL,NULL,'unverified_not_checked',0,'archive' FROM n;
 CREATE INDEX idx_preview_intake_export_email ON preview_intake(lower(trim(email)));
 INSERT INTO supplier_directory VALUES('overlap',' EMAIL0000001@FACTORY.TEST ','Fixture',NULL,NULL,'China',NULL,NULL,'verified',0);
`);
const db={prepare(text){return {bind(...args){return {all:async()=>({results:sql.prepare(text).all(...args)}),first:async()=>sql.prepare(text).get(...args)}}}}};
const expected=sql.prepare(directorySummarySql).get().AllContacts;
assert.equal(expected,n);
console.log('Synthetic dataset unique total:',expected);
for(const format of ['txt','csv']){
 let total=0,reported=0,headers=0,bytes=0,cursor='',last='',complete=false,batches=0;
 do{
  const response=await allContacts(new Request('https://preview.example.test/?'+new URLSearchParams({format,batch:'1',cursor})),db,{role:'admin'});
  assert.equal(response.status,200);const text=await response.text();bytes+=Buffer.byteLength(text);
  reported+=Number(response.headers.get('X-Export-Count'));
  complete=response.headers.get('X-Export-Complete')==='1';
  if(!complete){const next=decodeURIComponent(response.headers.get('X-Export-Cursor'));assert.ok(next>cursor);cursor=next;}
  const lines=text.split(format==='csv'?'\r\n':'\n').filter(Boolean);
  if(format==='csv'&&lines[0]?.startsWith('"Email"')){headers++;lines.shift();}
  for(const line of lines){const email=format==='csv'?line.match(/^"([^"]+)"/)[1]:line;assert.ok(email>last,'duplicate or unsorted address');last=email;total++;}
  if(++batches%50===0)console.log(format,total,batches);
 }while(!complete);
 assert.equal(total,expected);assert.equal(reported,expected);assert.equal(headers,format==='csv'?1:0);
 console.log(JSON.stringify({format,total,duplicates:0,batches,bytes,passed:true}));
}
