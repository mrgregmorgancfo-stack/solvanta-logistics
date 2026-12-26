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
