import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
const source=await readFile(new URL('../functions/lib/supplier-mcp-tools.js',import.meta.url),'utf8');
const {callSupplierTool,supplierTools}=await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'));
const admin={role:'admin'};
const id='12345678-1234-1234-1234-123456789012';
function fixture(){const calls=[];return {calls,db:{prepare(sql){return {bind(...args){calls.push({sql,args});return {async all(){return {results:[{id}]}},async first(){return {id}}}}}}}}}
test('search binds escaped wildcard and limits results',async()=>{const f=fixture();assert.deepEqual(await callSupplierTool(f.db,admin,'supplier_search',{query:'a%_'}),{records:[{id}]});assert.equal(f.calls[0].args[0],'%a\\%\\_%');assert.match(f.calls[0].sql,/LIMIT 25/);});
test('get binds UUID',async()=>{const f=fixture();assert.deepEqual(await callSupplierTool(f.db,admin,'supplier_get',{id}),{supplier:{id}});assert.deepEqual(f.calls[0].args,[id]);});
test('unauthorized and malformed requests never query database',async()=>{const f=fixture();for(const [user,name,args] of [[null,'supplier_search',{query:'a'}],[{role:'staff'},'supplier_get',{id}],[admin,'supplier_get',{id:'bad'}],[admin,'supplier_search',{query:' '}],[admin,'supplier_search',{query:'a',extra:true}],[admin,'unknown',{}]])await assert.rejects(callSupplierTool(f.db,user,name,args));assert.equal(f.calls.length,0);});
test('tool definitions expose only read operations',()=>assert.deepEqual(supplierTools.map(t=>t.name),['supplier_search','supplier_get','supplier_contacts','whatsapp_eligibility','whatsapp_history']));

test('contact lookup excludes direct contact channels',async()=>{const f=fixture();await callSupplierTool(f.db,admin,'supplier_contacts',{id});assert.deepEqual(f.calls[0].args,[id]);assert.match(f.calls[0].sql,/do_not_contact/);assert.doesNotMatch(f.calls[0].sql,/phone_e164|email|notes/);});

test('eligibility requires server phone configuration and never authorizes sending',async()=>{const f=fixture();await assert.rejects(callSupplierTool(f.db,admin,'whatsapp_eligibility',{id}));assert.equal(f.calls.length,0);const result=await callSupplierTool(f.db,admin,'whatsapp_eligibility',{id},{phoneNumberId:'123'});assert.equal(result.sendAuthorized,false);assert.deepEqual(f.calls[0].args,['123',id]);assert.match(f.calls[0].sql,/whatsapp_suppressions/);});

test('history is scoped to contact and configured phone and omits body',async()=>{const f=fixture();await assert.rejects(callSupplierTool(f.db,admin,'whatsapp_history',{id}));await callSupplierTool(f.db,admin,'whatsapp_history',{id},{phoneNumberId:'123'});assert.deepEqual(f.calls[0].args,[id,'123']);assert.doesNotMatch(f.calls[0].sql,/m\.body/);});
