const endpoint='https://platform-preview.solvanta-logistics.pages.dev/api/preview-stripe';
const link='plink_1UsMt5FfP1T2Ot42NqN3DjDi';
const bytes=s=>new TextEncoder().encode(s);
const done=()=>new Response(null,{status:204});
export async function handleStripe(request,env){
 if(request.url!==endpoint||request.method!=='POST')return new Response(null,{status:404});
 if(!env.PREVIEW_STRIPE_SIGNING||env.PREVIEW_STRIPE_TAX!=='none')return new Response(null,{status:503});
 const deny=()=>new Response(null,{status:400});
 const parts=(request.headers.get('stripe-signature')||'').split(',').map(x=>x.trim());
 const time=parts.find(x=>/^t=\d+$/.test(x))?.slice(2);
 const signatures=parts.filter(x=>/^v1=[a-f0-9]{64}$/.test(x));
 if(!time||Math.abs(Date.now()/1000-Number(time))>300||!signatures.length||Number(request.headers.get('content-length'))>262144)return deny();
 const raw=await request.text();
 if(raw.length>262144)return deny();
 const key=await crypto.subtle.importKey('raw',bytes(env.PREVIEW_STRIPE_SIGNING),{name:'HMAC',hash:'SHA-256'},false,['verify']);
 let ok=false;
 for(const sig of signatures.slice(0,4)){
  if(await crypto.subtle.verify('HMAC',key,Uint8Array.from(sig.slice(3).match(/../g),v=>parseInt(v,16)),bytes(time+'.'+raw))){ok=true;break}
 }
 if(!ok)return deny();
 let event;
 try{event=JSON.parse(raw)}catch{return deny()}
 const s=event?.data?.object;
 if(event?.livemode!==false||!['checkout.session.completed','checkout.session.async_payment_succeeded'].includes(event.type)||s?.payment_link!==link)return done();
 if(s.livemode!==false||s.mode!=='payment'||s.status!=='complete'||s.payment_status!=='paid'||s.currency!=='usd'||s.amount_total!==20000||s.amount_subtotal!==20000||s.automatic_tax?.enabled!==false||!/^cs_test_[A-Za-z0-9]+$/.test(s.id)||!/^TEST-[A-F0-9]{24}$/.test(s.client_reference_id))return done();
 await env.DB.prepare('UPDATE platform_loads SET paid=2 WHERE ref=? AND lane=0 AND kg=500 AND priority=0 AND cents=20000 AND paid=0').bind(s.client_reference_id).run();
 return done()
}