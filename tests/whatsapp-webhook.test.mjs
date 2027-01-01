import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHmac} from 'node:crypto';
const source=await readFile(new URL('../functions/api/whatsapp/webhook.js',import.meta.url),'utf8');
const {onRequest}=await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'));
const base='https://example.com/api/whatsapp/webhook';
const env={WHATSAPP_WEBHOOK_VERIFY_TOKEN:'v'.repeat(32),META_APP_SECRET:'test-secret',WHATSAPP_PHONE_NUMBER_ID:'123',WHATSAPP_BUSINESS_ACCOUNT_ID:'456'};
test('valid challenge',async()=>{const r=await onRequest({request:new Request(base+'?hub.mode=subscribe&hub.verify_token='+env.WHATSAPP_WEBHOOK_VERIFY_TOKEN+'&hub.challenge=abc'),env});assert.equal(r.status,200);assert.equal(await r.text(),'abc');});
test('wrong challenge token',async()=>{assert.equal((await onRequest({request:new Request(base+'?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=abc'),env})).status,403);});
function post(payload,secret=env.META_APP_SECRET){const body=JSON.stringify(payload);return new Request(base,{method:'POST',body,headers:{'x-hub-signature-256':'sha256='+createHmac('sha256',secret).update(body).digest('hex')}});}
test('reject invalid signature',async()=>{assert.equal((await onRequest({request:post({},'wrong'),env:{...env,DB:{}}})).status,403);});
test('signed status and inbound message persist together',async()=>{let batch;const DB={prepare(sql){return {bind(...args){return {sql,args};}}},async batch(s){batch=s;}};const payload={object:'whatsapp_business_account',entry:[{id:'456',changes:[{field:'messages',value:{metadata:{phone_number_id:'123'},messages:[{id:'m1',from:'15550123',type:'text',text:{body:'hello'},timestamp:'1'}],statuses:[{id:'m2',status:'failed',timestamp:'2',errors:[{code:131047}]}]}}]}]};const r=await onRequest({request:post(payload),env:{...env,DB}});assert.equal(r.status,200);assert.equal(batch.length,4);assert.ok(batch[2].args.includes('131047'));});
test('wrong account ignored',async()=>{const r=await onRequest({request:post({object:'whatsapp_business_account',entry:[{id:'wrong'}]}),env:{...env,DB:{}}});assert.equal(r.status,200);});

test('configuration diagnostics do not disclose secrets',async()=>{
 const logs=[];const original=console.warn;console.warn=(...args)=>logs.push(args);
 try{
  for(const [token,reason] of [[undefined,'missing'],[123,'invalid_type'],['private-short','too_short']]){
   const response=await onRequest({request:new Request(base),env:{...env,WHATSAPP_WEBHOOK_VERIFY_TOKEN:token}});
   assert.equal(response.status,503);assert.equal(await response.text(),'Unavailable');
   assert.deepEqual(logs.pop(),['whatsapp_webhook_config',{stage:'verification',reason}]);
  }
  const response=await onRequest({request:post({}),env:{...env,DB:undefined,META_APP_SECRET:undefined}});
  assert.equal(response.status,503);assert.equal(await response.text(),'Unavailable');
  assert.deepEqual(logs.pop(),['whatsapp_webhook_config',{stage:'delivery',missing:['DB','META_APP_SECRET']}]);
  assert.equal(logs.length,0);
 }finally{console.warn=original;}
});
test('configured endpoint rejects missing challenge without logging configuration failure',async()=>{
 const logs=[];const original=console.warn;console.warn=(...args)=>logs.push(args);
 try{const response=await onRequest({request:new Request(base),env});assert.equal(response.status,403);assert.equal(await response.text(),'Forbidden');assert.equal(logs.length,0);}
 finally{console.warn=original;}
});

test('processing diagnostics preserve filtering and redact payloads',async()=>{
 const logs=[];const original=console.info;console.info=(...args)=>logs.push(args);
 const payload=(account='456',phone='123',field='messages',messages=[{id:'private-message',from:'15550123',type:'text',text:{body:'private-body'}}])=>({object:'whatsapp_business_account',entry:[{id:account,changes:[{field,value:{metadata:{phone_number_id:phone},messages}}]}]});
 let writes=0;const DB={prepare(){return {bind(){return {};}}},async batch(){writes++;}};
 const cases=[
  [post(payload(),'wrong'),403,['signature_rejected']],
  [post(payload('wrong')),200,['signature_verified','account_mismatch','no_valid_records']],
  [post(payload('456','wrong')),200,['signature_verified','phone_mismatch','no_valid_records']],
  [post(payload('456','123','other')),200,['signature_verified','unsupported_event','no_valid_records']],
  [post({object:'other'}),200,['signature_verified','unsupported_event']],
  [post(payload('456','123','messages',[])),200,['signature_verified','no_valid_records']],
  [post(payload('456','123','messages',Array.from({length:101},(_,i)=>({id:String(i),from:'15550123'})))),413,['signature_verified','batch_too_large']]
 ];
 try{
  for(const [request,status,events] of cases){
   const response=await onRequest({request,env:{...env,DB}});
   assert.equal(response.status,status);
   assert.deepEqual(logs.splice(0),events.map(event=>['whatsapp_webhook_processing',{event}]));
  }
  assert.equal(writes,0);
  assert.equal((await onRequest({request:post(payload()),env:{...env,DB}})).status,200);
  assert.equal(writes,1);
  assert.deepEqual(logs.splice(0),['signature_verified','persistence_success'].map(event=>['whatsapp_webhook_processing',{event}]));
  const failingDB={...DB,async batch(){throw Error('private database error');}};
  const response=await onRequest({request:post(payload()),env:{...env,DB:failingDB}});
  assert.equal(response.status,503);assert.equal(await response.text(),'Temporary failure');
  assert.deepEqual(logs.splice(0),['signature_verified','persistence_failed'].map(event=>['whatsapp_webhook_processing',{event}]));
 }finally{console.info=original;}
});

test('signed French opt-out persists durable peer suppression in same batch',async()=>{
 let batch;const DB={prepare(sql){return {bind(...args){return {sql,args};}}},async batch(s){batch=s;}};
 const payload={object:'whatsapp_business_account',entry:[{id:'456',changes:[{field:'messages',value:{metadata:{phone_number_id:'123'},messages:[{id:'stop1',from:'12025550123',type:'text',text:{body:' DÉSABONNER '},timestamp:'1'}]}}]}]};
 assert.equal((await onRequest({request:post(payload),env:{...env,DB}})).status,200);
 assert.equal(batch.length,4);
 assert.match(batch[0].sql,/INSERT OR IGNORE INTO whatsapp_suppressions/);
 assert.deepEqual(batch[0].args,['123','12025550123','stop1']);
});

test('signed status correlates uncertain dispatch by opaque ID and recipient',async()=>{
 let batch;const DB={prepare(sql){return {bind(...args){return {sql,args};}}},async batch(s){batch=s;}};
 const id='12345678-1234-1234-1234-123456789012';
 const payload={object:'whatsapp_business_account',entry:[{id:'456',changes:[{field:'messages',value:{metadata:{phone_number_id:'123'},statuses:[{id:'wamid.fixture',status:'delivered',timestamp:'1',recipient_id:'12025550123',biz_opaque_callback_data:'solvanta:'+id}]}}]}]};
 assert.equal((await onRequest({request:post(payload),env:{...env,DB}})).status,200);
 assert.equal(batch.length,3);
 assert.match(batch[0].sql,/UPDATE OR IGNORE whatsapp_dispatches/);
 assert.deepEqual(batch[0].args,['wamid.fixture',id,'123','12025550123']);
});

test('preview requires explicit inbound allowlist for messages and statuses',async()=>{
 const payload={object:'whatsapp_business_account',entry:[{id:'456',changes:[{field:'messages',value:{metadata:{phone_number_id:'123'},messages:[{id:'m1',from:'12025550123',type:'text',text:{body:'allowed'}},{id:'m2',from:'12025550124',type:'text',text:{body:'excluded'}}],statuses:[{id:'s1',recipient_id:'12025550123',status:'sent',timestamp:'1'},{id:'s2',recipient_id:'12025550124',status:'sent',timestamp:'1'}]}}]}]};
 const request=()=>new Request('https://feature-supplier-management.solvanta-logistics.pages.dev/api/whatsapp/webhook',post(payload));
 let batches=[];const DB={prepare(sql){return {bind(...args){return {sql,args};}}},async batch(s){batches.push(s);}};
 for(const list of [undefined,'','invalid','+12025550123,invalid']){
  assert.equal((await onRequest({request:request(),env:{...env,DB,WHATSAPP_INBOUND_ALLOWED_RECIPIENTS:list}})).status,200);
 }
 assert.equal(batches.length,0);
 assert.equal((await onRequest({request:request(),env:{...env,DB,WHATSAPP_INBOUND_ALLOWED_RECIPIENTS:'+12025550123'}})).status,200);
 assert.equal(batches.length,1);assert.equal(batches[0].length,4);
 assert.ok(!JSON.stringify(batches).includes('excluded'));assert.ok(!JSON.stringify(batches).includes('12025550124'));
});
