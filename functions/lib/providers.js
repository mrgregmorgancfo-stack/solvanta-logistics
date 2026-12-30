// Host and session checks are enforced by desk.js before any provider call.
const base='https://platform-preview.solvanta-logistics.pages.dev';
export const stripeReady=env=>/^(sk|rk)_test_/.test(env.PREVIEW_STRIPE_KEY||'')&&['none','automatic'].includes(env.PREVIEW_STRIPE_TAX);
const zohoReady=e=>['CLIENT_ID','CLIENT_SECRET','REFRESH_TOKEN','ACCOUNT_ID','FROM'].every(k=>e['PREVIEW_ZOHO_'+k])&&/^\d+$/.test(e.PREVIEW_ZOHO_ACCOUNT_ID)&&/^[a-z0-9._+-]+@solvantalogistics\.com$/i.test(e.PREVIEW_ZOHO_FROM);
async function json(fetcher,url,options){
 const r=await fetcher(url,{...options,redirect:'error',signal:AbortSignal.timeout(8000)});
 if(!r.ok)throw Error('Provider unavailable');
 return r.json()
}
export async function probe(env,fetcher=fetch){
 let whatsapp='Missing configuration';
 const version=env.WHATSAPP_GRAPH_VERSION,phone=env.WHATSAPP_PHONE_NUMBER_ID;
 if(/^v\d+\.\d+$/.test(version)&&/^\d+$/.test(phone)&&env.WHATSAPP_ACCESS_TOKEN){
  try{
   const data=await json(fetcher,'https://graph.facebook.com/'+version+'/'+phone+'?fields=id',{headers:{Authorization:'Bearer '+env.WHATSAPP_ACCESS_TOKEN}});
   whatsapp=data.id===phone?'Phone verified · read only':'Phone mismatch'
  }catch{whatsapp='Read check failed'}
 }
 return {whatsapp,stripe:stripeReady(env)?'Test key configured':'Test key or tax setting missing',zoho:zohoReady(env)?'Draft credentials configured':'Draft credentials missing'}
}
export async function draft(env,row,fetcher=fetch){
 if(!zohoReady(env))throw Error('Draft unavailable');
 const token=await json(fetcher,'https://accounts.zohocloud.ca/oauth/v2/token',{method:'POST',body:new URLSearchParams({grant_type:'refresh_token',refresh_token:env.PREVIEW_ZOHO_REFRESH_TOKEN,client_id:env.PREVIEW_ZOHO_CLIENT_ID,client_secret:env.PREVIEW_ZOHO_CLIENT_SECRET})});
 if(!token.access_token)throw Error('Authorization unavailable');
 const status=['Booking confirmed','Awaiting collection','Collected','In transit','Out for delivery','Delivered'][row.stage];
 const result=await json(fetcher,'https://mail.zohocloud.ca/api/accounts/'+env.PREVIEW_ZOHO_ACCOUNT_ID+'/messages',{method:'POST',headers:{Authorization:'Zoho-oauthtoken '+token.access_token,'Content-Type':'application/json'},body:JSON.stringify({mode:'draft',fromAddress:env.PREVIEW_ZOHO_FROM,toAddress:env.PREVIEW_ZOHO_FROM,subject:'[PREVIEW] '+row.ref,content:'Test shipment '+row.ref+' · '+status,mailFormat:'plaintext'})});
 if(result.status?.code!==200)throw Error('Draft unavailable');
 return {saved:true}
}
export async function checkout(env,row,session,fetcher=fetch){
 if(!stripeReady(env)||row.paid||!/^TEST-[A-F0-9]{24}$/.test(row.ref))throw Error('Checkout unavailable');
 const headers={Authorization:'Bearer '+env.PREVIEW_STRIPE_KEY};
 const endpoint='https://api.stripe.com/v1/checkout/sessions';
 if(session!==undefined){
  if(!/^cs_test_[a-zA-Z0-9]+$/.test(session))throw Error('Invalid session');
  const r=await json(fetcher,endpoint+'/'+session,{headers});
  if(r.id!==session||r.livemode!==false||r.status!=='complete'||r.mode!=='payment'||r.payment_status!=='paid'||r.client_reference_id!==row.ref||r.currency!=='usd'||r.amount_subtotal!==row.cents||r.amount_total<row.cents||!Number.isSafeInteger(r.amount_total))throw Error('Payment not verified');
  return {verified:true,total:r.amount_total}
 }
 headers['Idempotency-Key']='solvanta-'+row.ref+'-'+Math.floor(Date.now()/86400000);
 const body=new URLSearchParams({mode:'payment',client_reference_id:row.ref,'line_items[0][price_data][currency]':'usd','line_items[0][price_data][unit_amount]':String(row.cents),'line_items[0][price_data][product_data][name]':'Solvanta test freight · '+row.ref,'line_items[0][quantity]':'1','automatic_tax[enabled]':String(env.PREVIEW_STRIPE_TAX==='automatic'),success_url:base+'/desk?ref='+row.ref+'&session={CHECKOUT_SESSION_ID}',cancel_url:base+'/desk?ref='+row.ref});
 const r=await json(fetcher,endpoint,{headers,method:'POST',body});
 if(r.livemode!==false||!r.id?.startsWith('cs_test_')||!r.url||new URL(r.url).origin!=='https://checkout.stripe.com')throw Error('Invalid checkout');
 return {url:r.url}
}