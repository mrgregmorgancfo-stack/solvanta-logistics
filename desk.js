'use strict';
const $=id=>document.getElementById(id),staff=location.search==='?staff';
const stages=['Booking confirmed','Awaiting collection','Collected','In transit','Out for delivery','Delivered'];
const usd=cents=>'USD '+(cents/100).toFixed(2);
let stripe=false,rows=[],busy=false,ref;
const node=(tag,str)=>{const e=document.createElement(tag);e.textContent=str;return e};
const button=(label,fn)=>{const el=node('button',label);el.onclick=fn;return el};
async function api(action,data={}){
 const r=await fetch('/api/desk',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action,...data})});
 const result=await r.json();
 if(!r.ok){
  if(r.status===401&&!staff){$('grid').hidden=true;$('login').hidden=false;$('account').replaceChildren();rows=[]}
  throw Error(result.error||'Please retry.')
 }
 return result
}
async function run(fn){
 if(busy)return;
 busy=true;$('message').textContent='';
 try{await fn()}catch(e){$('message').textContent=e.message;$('message').scrollIntoView({block:'nearest'})}finally{busy=false}
}
function quote(){
 ref='TEST-'+crypto.randomUUID().replaceAll('-','').slice(0,24).toUpperCase();
 const far=$('lane').selectedIndex;
 $('price').textContent=$('kg').validity.valid?usd(Math.round(((far?18000:7500)+$('kg').valueAsNumber*(far?55:25))*($('priority').selectedIndex?1.3:1))):'Check the weight'
}
$('booking').oninput=quote;quote();
$('auth').onsubmit=e=>{
 e.preventDefault();run(async()=>{
 await api(e.submitter?.value||'login',{handle:$('handle').value,password:$('password').value});
 $('password').value='';await refresh()
 })
};
$('booking').onsubmit=e=>{
 e.preventDefault();run(async()=>{
 const saved=await api('book',{ref,lane:$('lane').selectedIndex,priority:$('priority').selectedIndex,kg:$('kg').valueAsNumber});
 quote();await refresh(saved.ref)
 })
};
async function refresh(selected){
 const data=await api(staff?'dispatch':'list');
 stripe=data.stripe;rows=data.loads;$('login').hidden=true;$('grid').hidden=false;
 if(staff){
  $('left').replaceChildren(node('h2','Preview operations'),node('p',rows.length+' recent bookings'),node('p',rows.filter(r=>r.stage===5).length+' delivered'),node('p',usd(rows.reduce((s,r)=>s+(r.paid?r.cents:0),0))+' test payments'),button('Check integrations',()=>run(async()=>{
 const result=await api('probe');$('message').textContent='Stripe · '+result.stripe+' | Zoho · '+result.zoho+' | WhatsApp · '+result.whatsapp
 })));
 }else $('account').replaceChildren(node('span',data.handle+' · '),button('Sign out',()=>run(async()=>{await api('logout');location.replace('/desk')})));
 $('history').replaceChildren(...rows.map(r=>new Option(r.ref+' · '+stages[r.stage],r.ref)));
 if(rows.some(r=>r.ref===selected))$('history').value=selected;
 show()
}
function show(){
 const r=rows.find(r=>r.ref===$('history').value),box=$('invoice');
 $('mapbox').hidden=$('updates').hidden=!r;
 if(!r){box.textContent='No shipments yet.';return}
 const dest=r.lane?'San Francisco':'Seattle';
 box.replaceChildren(node('h3','Sample invoice · '+r.ref),node('p',r.created+' UTC · Portland → '+dest),node('p',r.kg+' kg · '+(r.priority?'Priority':'Standard')),node('strong',usd(r.cents)+(r.paid===2?' · Stripe sandbox confirmed · tax-free':r.paid?' · Paid (simulation)':' · Unpaid')),node('br',''),button('Print invoice',()=>window.print()));
 const change=action=>run(async()=>{await api(action,{ref:r.ref,stage:r.stage});await refresh(r.ref)});
 if(staff)box.append(button('Save internal Zoho test draft',()=>run(async()=>{await api('draft',{ref:r.ref});$('message').textContent='Draft saved. No message sent.'})));
 if(!staff&&!r.paid&&stripe)box.append(button('Stripe test checkout',()=>run(async()=>{const session=await api('checkout',{ref:r.ref});location.assign(session.url)})));
 if(!stripe&&!staff&&!r.paid)box.append(button('Simulate payment',()=>change('pay')));
 if(!staff&&!stripe&&!r.paid&&r.kg===500&&r.lane===0&&r.priority===0&&r.cents===20000){
  const link=node('a','Open Stripe sandbox · USD 200.00');
  link.href='https://buy.stripe.com/test_8x2dR95KCd6d4gtbn7eME00?client_reference_id='+encodeURIComponent(r.ref);
  link.target='_blank';link.rel='noopener noreferrer';
  box.append(node('br',''),link,node('p','Test cards only. Choose either Stripe or the local simulation. After Stripe checkout, return here and select Refresh.'));
 }
 if(!staff&&r.stage<5)box.append(button('Advance demo',()=>change('advance')));
 box.append(node('h3',stages[r.stage]));
 $('line').setAttribute('d',r.lane?'M108 80 Q152 142 225 122':'M108 80 Q200 100 262 30');
 $('destination').textContent=dest;$('destination').setAttribute('x',r.lane?216:258);$('destination').setAttribute('y',r.lane?145:22);
 const path=$('line'),pt=path.getPointAtLength(path.getTotalLength()*[0,0,.05,.5,.9,1][r.stage]);
 $('pin').setAttribute('cx',pt.x);$('pin').setAttribute('cy',pt.y);
 $('timeline').replaceChildren(...r.history.sort((a,b)=>a.stage-b.stage).map(e=>node('li',stages[e.stage]+' · '+e.at+' UTC')));
 $('draft').textContent=$('channel').value+' draft · '+r.ref+' · '+stages[r.stage]+' · Portland to '+dest
}
$('history').onchange=$('channel').onchange=show;
$('refresh').onclick=()=>run(()=>refresh($('history').value));
run(async()=>{try{
 const params=new URLSearchParams(location.search),saved=params.get('ref'),session=params.get('session');
 await refresh(saved);
 if(!staff&&session&&saved){
  window.history.replaceState({},'','/desk');
  const result=await api('confirm',{ref:saved,session});await refresh(saved);
  $('message').textContent='Stripe sandbox confirmed · '+usd(result.total)
 }
 }catch(e){if(staff){const link=node('a','Sign in as an administrator');link.href='/admin';$('message').replaceChildren(link,' to view recent bookings.')}else if(e.message!=='Sign in to continue.')throw e}});
