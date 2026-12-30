import {test} from 'node:test';
import assert from 'node:assert/strict';
import {checkout,draft,probe,stripeReady} from '../functions/lib/providers.js';
const row={ref:'TEST-'+'A'.repeat(24),cents:20000,stage:2};
const env={PREVIEW_STRIPE_KEY:'rk_test_fixture',PREVIEW_STRIPE_TAX:'none'};
test('checkout restricted to test keys and fixed redirect',async()=>{
 assert.equal(stripeReady({PREVIEW_STRIPE_KEY:'sk_live_fixture',PREVIEW_STRIPE_TAX:'none'}),false);
 assert.equal(stripeReady({}),false);
 const result=await checkout(env,row,undefined,async(url,opts)=>{
 assert.equal(opts.body.get('line_items[0][price_data][unit_amount]'),'20000');
 assert.equal(opts.body.get('client_reference_id'),row.ref);
 assert.equal(opts.body.get('automatic_tax[enabled]'),'false');
 return Response.json({livemode:false,id:'cs_test_a',url:'https://checkout.stripe.com/test'})
 });
 assert.equal(result.url,'https://checkout.stripe.com/test')
});
test('Stripe completion requires matching reference, amount, currency, mode and paid status',async()=>{
 const valid={id:'cs_test_a',amount_total:20000,amount_subtotal:20000,status:'complete',payment_status:'paid',currency:'usd',mode:'payment',client_reference_id:row.ref,livemode:false};
 const attempt=patch=>checkout(env,row,valid.id,async()=>Response.json({...valid,...patch}));
 assert.equal((await attempt({})).verified,true);
 for(const patch of [{livemode:true},{amount_subtotal:1},{amount_total:1},{currency:'eur'},{client_reference_id:'other'},{payment_status:'unpaid'},{id:'other'},{mode:'setup'}])await assert.rejects(attempt(patch))
});
test('Zoho only creates an internal draft',async()=>{
 const e={PREVIEW_ZOHO_CLIENT_ID:'x',PREVIEW_ZOHO_CLIENT_SECRET:'x',PREVIEW_ZOHO_REFRESH_TOKEN:'x',PREVIEW_ZOHO_ACCOUNT_ID:'123',PREVIEW_ZOHO_FROM:'qa@solvantalogistics.com'};
 let calls=0;
 await draft(e,row,async(url,opt)=>{
 calls++;if(calls===1)return Response.json({access_token:'fixture'});
 const body=JSON.parse(opt.body);assert.equal(body.mode,'draft');assert.equal(body.toAddress,e.PREVIEW_ZOHO_FROM);return Response.json({status:{code:200}})
 });assert.equal(calls,2);
 await assert.rejects(draft({},row))
});
test('Meta status check reads only the configured ID',async()=>{
 const e={WHATSAPP_GRAPH_VERSION:'v23.0',WHATSAPP_PHONE_NUMBER_ID:'123',WHATSAPP_ACCESS_TOKEN:'fixture'};
 const result=await probe(e,async(url,opt)=>{assert.equal(opt.method,undefined);assert.ok(url.endsWith('/123?fields=id'));return Response.json({id:'123'})});
 assert.match(result.whatsapp,/verified/);assert.ok(!JSON.stringify(result).includes('fixture'))
});