import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
const source = await readFile(new URL('../functions/api/[[path]].js',import.meta.url),'utf8');
const {onRequest} = await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'));
const secret='test-only-secret-not-for-production-123456';
async function session(){
 const payload=Buffer.from(JSON.stringify({sub:'test-user',exp:Math.floor(Date.now()/1000)+3600})).toString('base64url');
 const key=await crypto.subtle.importKey('raw',new TextEncoder().encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign']);
 const sig=Buffer.from(await crypto.subtle.sign('HMAC',key,new TextEncoder().encode(payload))).toString('base64url');
 return 'solvanta_session='+payload+'.'+sig;
}
async function call(path,{role='admin',authenticated=true,method='GET',body,origin}={}){
 const queries=[];
 const DB={prepare(sql){queries.push(sql);return {bind(){return this},async first(){if(sql.includes('FROM staff_users'))return {id:'test-user',email:'test@example.invalid',role,active:1};if(sql.includes('COUNT(*)'))return {n:0};throw Error('Unexpected query');},async all(){return {results:[]}}}}};
 const headers={};if(authenticated)headers.Cookie=await session();if(origin)headers.Origin=origin;if(body!==undefined)headers['Content-Type']='application/json';
 const response=await onRequest({request:new Request('https://example.invalid/api/'+path,{method,headers,body:body===undefined?undefined:JSON.stringify(body)}),env:{DB,SESSION_SECRET:secret}});
 return {status:response.status,data:await response.json(),queries};
}
test('anonymous supplier access denied',async()=>assert.equal((await call('suppliers',{authenticated:false})).status,401));
test('staff supplier access denied',async()=>assert.equal((await call('suppliers',{role:'staff'})).status,403));
test('cross-origin mutation denied',async()=>assert.equal((await call('suppliers',{method:'POST',body:{},origin:'https://other.invalid'})).status,403));
test('administrator list pagination',async()=>{const r=await call('suppliers?page=2&limit=10');assert.equal(r.status,200);assert.equal(r.data.page,2);assert.equal(r.data.limit,10);assert.equal(r.data.total,0);});
test('invalid pagination rejected',async()=>assert.equal((await call('suppliers?limit=251')).status,400));
test('invalid status rejected',async()=>assert.equal((await call('suppliers?status=bad')).status,400));
test('missing company rejected',async()=>assert.equal((await call('suppliers',{method:'POST',body:{}})).status,400));
test('invalid phone rejected',async()=>assert.equal((await call('suppliers/abc/contacts',{method:'POST',body:{phone_e164:'123'}})).status,400));
test('unsafe website rejected',async()=>assert.equal((await call('suppliers',{method:'POST',body:{company_name:'Test',website:'javascript:alert(1)'}})).status,400));
test('search input not interpolated into SQL',async()=>{const q="' OR 1=1 --";const r=await call('suppliers?q='+encodeURIComponent(q));assert.equal(r.status,200);assert.ok(r.queries.every(sql=>!sql.includes(q)));});
