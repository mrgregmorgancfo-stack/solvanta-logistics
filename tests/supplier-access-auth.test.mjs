import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {webcrypto} from 'node:crypto';
Object.defineProperty(globalThis,'crypto',{value:webcrypto,configurable:true});
const {verifyAccess:checkAccess}=await import('data:text/javascript;base64,'+Buffer.from(await readFile(new URL('../workers/supplier-mcp/access-auth.js',import.meta.url))).toString('base64'));
const pair=await crypto.subtle.generateKey({name:'RSASSA-PKCS1-v1_5',modulusLength:2048,publicExponent:new Uint8Array([1,0,1]),hash:'SHA-256'},true,['sign','verify']);
const jwk={...await crypto.subtle.exportKey('jwk',pair.publicKey),kid:'test'};
const now=1800000000;
const claims={iss:'https://fixture.cloudflareaccess.com',aud:['aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'],exp:now+60,iat:now,sub:'subject',email:'admin@example.test'};
const enc=x=>Buffer.from(JSON.stringify(x)).toString('base64url');
async function req(overrides={},tamper=false){const body=enc({alg:'RS256',kid:'test'})+'.'+enc({...claims,...overrides});const sig=Buffer.from(await crypto.subtle.sign('RSASSA-PKCS1-v1_5',pair.privateKey,new TextEncoder().encode(body))).toString('base64url');return new Request('https://mcp.solvantalogistics.com/mcp',{headers:{'Cf-Access-Jwt-Assertion':body+'.'+(tamper?'AAAA':sig)}})}
const transport=async()=>Response.json({keys:[jwk]});
const config={MCP_ACCESS_ISSUER:claims.iss,MCP_ACCESS_AUDIENCE:claims.aud[0],MCP_ADMIN_EMAIL:claims.email};
const verifyAccess=(request,db,transport,now,log)=>checkAccess(request,db,transport,now,log,config);
const db={prepare:()=>({bind:()=>({first:async()=>({id:'admin',role:'admin'})})})};
test('signed administrator assertion accepted',async()=>assert.equal((await verifyAccess(await req(),db,transport,now)).id,'admin'));
test('invalid assertions fail closed',async()=>{for(const o of [{exp:now},{aud:['other']},{iss:'https://other.example'},{email:'other@example.com'},{nbf:now+1},{iat:now+60}])assert.equal(await verifyAccess(await req(o),db,transport,now),null);assert.equal(await verifyAccess(await req({},true),db,transport,now),null);assert.equal(await verifyAccess(new Request('https://mcp.solvantalogistics.com'),db,transport,now),null)});
test('disabled administrator or key fetch failure denied',async()=>{assert.equal(await verifyAccess(await req(),{prepare:()=>({bind:()=>({first:async()=>null})})},transport,now),null);assert.equal(await verifyAccess(await req(),db,async()=>{throw Error()},now),null)});

test('exact string audience and case-insensitive administrator email accepted',async()=>{
 assert.equal((await verifyAccess(await req({aud:claims.aud[0],email:"ADMIN@EXAMPLE.TEST"}),db,transport,now)).id,'admin');
});
test('opaque bearer is never accepted in place of a signed Access assertion',async()=>{
 const events=[];
 const request=new Request('https://mcp.solvantalogistics.com/mcp',{headers:{Authorization:'Bearer oauth:synthetic-sensitive-token'}});
 assert.equal(await verifyAccess(request,db,transport,now,e=>events.push(e)),null);
 assert.deepEqual(events,[{event:'supplier_mcp_access',reason:'assertion_missing',assertionPresent:false,bearerPresent:true}]);
});
test('JWT diagnostics redact all token, claim and exception values and preserve fail-closed behavior',async()=>{
 const cases=[
  [await req({iss:'https://sensitive.example'}),db,transport,'issuer_mismatch'],
  [await req({aud:'sensitive-audience'}),db,transport,'audience_mismatch'],
  [await req({exp:now}),db,transport,'expiry_invalid'],
  [await req({iat:now+60}),db,transport,'issued_at_invalid'],
  [await req({nbf:now+1}),db,transport,'not_yet_valid'],
  [await req({email:'sensitive@example.com'}),db,transport,'administrator_mismatch'],
  [await req({sub:''}),db,transport,'subject_invalid'],
  [await req({},true),db,transport,'signature_invalid'],
  [await req(),db,async()=>{throw Error('sensitive-key-error')},'jwks_unavailable'],
  [await req(),db,async()=>Response.json({keys:[]}),'signing_key_rejected'],
  [await req(),{prepare:()=>{throw Error('sensitive-db-error')}},transport,'administrator_lookup_failed'],
  [await req(),{prepare:()=>({bind:()=>({first:async()=>null})})},transport,'administrator_inactive'],
  [new Request('https://mcp.solvantalogistics.com/mcp',{headers:{'Cf-Access-Jwt-Assertion':'sensitive.invalid.secret'}}),db,transport,'assertion_malformed'],
 ];
 for(const [request,d,t,reason] of cases){
  const events=[];
  assert.equal(await verifyAccess(request,d,t,now,e=>events.push(e)),null);
  assert.deepEqual(events,[{event:'supplier_mcp_access',reason,assertionPresent:true,bearerPresent:false}]);
 }
});
test('invalid assertions cannot reach D1; logging failures do not change authorization',async()=>{
 const noDb={prepare:()=>{assert.fail('D1 must not be reached');}};
 assert.equal(await verifyAccess(await req({},true),noDb,transport,now),null);
 assert.equal((await verifyAccess(await req(),db,transport,now,()=>{throw Error('logger unavailable')})).id,'admin');
});
test('malformed audience arrays and timestamps fail closed',async()=>{
 for(const overrides of [{aud:[claims.aud[0],123]},{aud:[]},{iat:now,exp:now},{sub:' '}]){
  assert.equal(await verifyAccess(await req(overrides),db,transport,now),null);
 }
});

test('preview Worker handles exact resource authentication, initialization and read-only dispatch',async()=>{
 const encode=s=>'data:text/javascript;base64,'+Buffer.from(s).toString('base64');
 const load=path=>readFile(new URL('../'+path,import.meta.url),'utf8');
 const tools=encode(await load('functions/lib/supplier-mcp-tools.js'));
 const protocol=encode((await load('functions/lib/supplier-mcp-protocol.js')).replace('./supplier-mcp-tools.js',tools));
 const http=encode((await load('functions/lib/supplier-mcp-http.js')).replace('./supplier-mcp-protocol.js',protocol));
 const auth=encode(await load('workers/supplier-mcp/access-auth.js'));
 const worker=(await import(encode((await load('workers/supplier-mcp/index.js')).replace('./access-auth.js',auth).replace('../../functions/lib/supplier-mcp-http.js',http)))).default;
 const realFetch=globalThis.fetch,realInfo=console.info,logs=[];
 globalThis.fetch=transport;
 console.info=(...args)=>logs.push(args);
 try{
  const liveNow=Math.floor(Date.now()/1000);
  const assertion=(await req({iat:liveNow,exp:liveNow+60})).headers.get('Cf-Access-Jwt-Assertion');
  const env={...config,DB:db,SUPPLIER_MCP_ENABLED:'true'};
  const make=(message,headers={},path='/mcp',host='mcp.solvantalogistics.com')=>new Request('https://'+host+path,{method:'POST',headers:{'Content-Type':'application/json',...headers},body:JSON.stringify(message)});
  const list={jsonrpc:'2.0',id:1,method:'tools/list'};
  const denial=await worker.fetch(make(list,{Authorization:'Bearer not-an-access-assertion'}),env);
  assert.equal(denial.status,401);
  assert.equal(denial.headers.get('WWW-Authenticate'),'Bearer error="invalid_token", resource_metadata="https://mcp.solvantalogistics.com/.well-known/oauth-protected-resource/mcp"');
  assert.equal(await denial.text(),'');
  const headers={'Cf-Access-Jwt-Assertion':assertion,Authorization:'Bearer opaque-token'};
  assert.equal((await worker.fetch(make(list,headers),{...env,SUPPLIER_MCP_ENABLED:'false'})).status,404);
  assert.equal((await worker.fetch(make(list,headers,'/other'),env)).status,404);
  assert.equal((await worker.fetch(make(list,headers,'/mcp','solvantalogistics.com'),env)).status,404);
  const initial=await worker.fetch(make({jsonrpc:'2.0',id:2,method:'initialize',params:{protocolVersion:'2025-03-26'}},headers),env);
  assert.equal(initial.status,200);
  assert.equal((await initial.json()).result.protocolVersion,'2025-03-26');
  const notification=await worker.fetch(make({jsonrpc:'2.0',method:'notifications/initialized'},headers),env);
  assert.equal(notification.status,202);
  const discovery=await worker.fetch(make(list,headers),env);
  assert.equal(discovery.status,200);
  assert.deepEqual((await discovery.json()).result.tools.map(t=>t.name),['supplier_search','supplier_get','supplier_contacts','whatsapp_eligibility','whatsapp_history']);
  const unsupported=await worker.fetch(make({jsonrpc:'2.0',id:3,method:'tools/call',params:{name:'whatsapp_send',arguments:{}}},headers),env);
  assert.equal((await unsupported.json()).error.code,-32602);
  for(const [label,event] of logs){
   assert.equal(label,'supplier_mcp_access');
   assert.deepEqual(Object.keys(event).sort(),['assertionPresent','bearerPresent','event','reason']);
  }
  assert(!JSON.stringify(logs).includes(assertion));
  assert(!JSON.stringify(logs).includes('opaque-token'));
 }finally{globalThis.fetch=realFetch;console.info=realInfo;}
});

test('missing configuration rejects requests before key retrieval',async()=>{
 assert.equal(await checkAccess(await req(),db,transport,now),null);
});
test('key endpoint rejects redirects and sanitizes transport errors',async()=>{
 for(const [fetchKeys,reason] of [
  [async(url,opts)=>{assert.equal(opts.redirect,'error');return new Response(null,{status:302})},'jwks_http_302'],
  [async()=>{throw new TypeError('private')},'jwks_transport_error'],
  [async()=>Response.json({}),'jwks_invalid_format'],
  [async()=>new Response('invalid'),'jwks_invalid_json']
 ]){
  const events=[];
  assert.equal(await verifyAccess(await req(),db,fetchKeys,now,e=>events.push(e)),null);
  assert.equal(events[0].reason,reason);
 }
});

test('history isolates channels, ambiguous numbers and conflicting contact links',async()=>{
 const {DatabaseSync}=await import('node:sqlite');
 const sqlite=new DatabaseSync(':memory:');
 const code=await readFile(new URL('../functions/lib/supplier-mcp-tools.js',import.meta.url));
 const {callSupplierTool}=await import('data:text/javascript;base64,'+code.toString('base64'));
 const a='00000000-0000-4000-8000-000000000001', b='00000000-0000-4000-8000-000000000002';
 sqlite.exec(`CREATE TABLE supplier_contacts(id,phone_e164);
 CREATE TABLE supplier_conversations(id,peer_id,phone_number_id,contact_id);
 CREATE TABLE supplier_messages(id,conversation_id,direction,message_type,created_at);
 INSERT INTO supplier_conversations VALUES(1,'15550100001','42',NULL);
 INSERT INTO supplier_messages VALUES(1,1,'inbound','text','2026-01-01');`);
 const insert=sqlite.prepare("INSERT INTO supplier_contacts VALUES(?,'+15550100001')");
 const adapter={prepare:sql=>({bind:(...args)=>({all:async()=>({results:sqlite.prepare(sql).all(...args)})})})};
 const count=async(id,phoneNumberId='42')=>(await callSupplierTool(adapter,{role:'admin'},'whatsapp_history',{id},{phoneNumberId})).records.length;
 insert.run(a);
 assert.equal(await count(a),1);
 assert.equal(await count(a,'43'),0);
 insert.run(b);
 assert.equal(await count(a),0);
 sqlite.prepare('UPDATE supplier_conversations SET contact_id=?').run(b);
 assert.equal(await count(a),0);
 assert.equal(await count(b),1);
 sqlite.exec("UPDATE supplier_contacts SET phone_e164='+15550100002'");
 assert.equal(await count(b),0);
 sqlite.close();
});
