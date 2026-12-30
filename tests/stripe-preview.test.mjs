import test from 'node:test';
import assert from 'node:assert/strict';
import {createHmac,randomUUID} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {handleStripe} from '../functions/lib/preview-stripe.js';
const db=new DatabaseSync(':memory:');
db.exec('CREATE TABLE platform_loads(ref TEXT,lane INTEGER,kg INTEGER,priority INTEGER,cents INTEGER,paid INTEGER)');
const ref='TEST-'+'B'.repeat(24);
db.prepare('INSERT INTO platform_loads VALUES(?,0,500,0,20000,0)').run(ref);
const env={PREVIEW_STRIPE_SIGNING:randomUUID(),PREVIEW_STRIPE_TAX:'none',DB:{prepare:sql=>({bind:v=>({run:()=>db.prepare(sql).run(v)})})}};
const sample={id:'cs_test_a',payment_link:'plink_1UsMt5FfP1T2Ot42NqN3DjDi',client_reference_id:ref,livemode:false,mode:'payment',status:'complete',payment_status:'paid',currency:'usd',amount_total:20000,amount_subtotal:20000,automatic_tax:{enabled:false}};
const url='https://platform-preview.solvanta-logistics.pages.dev/api/preview-stripe';
async function run(patch={},age=0,key=env.PREVIEW_STRIPE_SIGNING,target=url){
 const t=Math.floor(Date.now()/1000)-age;
 const body=JSON.stringify({type:'checkout.session.completed',livemode:false,data:{object:{...sample,...patch}}});
 const sig=createHmac('sha256',key).update(t+'.'+body).digest('hex');
 return (await handleStripe(new Request(target,{method:'POST',body,headers:{'stripe-signature':'t='+t+',v1='+sig}}),env)).status
}
const paid=()=>db.prepare('SELECT paid FROM platform_loads').get().paid;
test('preview host and signed timestamps required',async()=>{
 assert.equal(await run({},0,undefined,'https://example.invalid/api/preview-stripe'),404);
 assert.equal(await run({},360),400);assert.equal(await run({},0,'bad'),400);assert.equal(paid(),0)
});
test('unrelated, taxed, unpaid and live events cannot settle an invoice',async()=>{
 for(const p of [{payment_link:'other'},{automatic_tax:{enabled:true}},{payment_status:'unpaid'},{livemode:true},{amount_total:1},{currency:'eur'},{client_reference_id:'TEST-'+'D'.repeat(24)}]){await run(p);assert.equal(paid(),0)}
});
test('one matching event settles the sample only once',async()=>{
 assert.equal(await run(),204);assert.equal(paid(),2);
 assert.equal(await run(),204);assert.equal(db.prepare('SELECT changes() AS n').get().n,0)
});