'use strict';
const el=id=>document.getElementById(id),form=el('login');
let activate=false;
async function request(action,data){
 const r=await fetch('/api/partner/'+action,{cache:'no-store',...(data?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)}:{})});
 if(!r.ok)throw Error(r.status===429?'Too many attempts. Try again in 15 minutes.':'Check your sign-in details or contact procurement.');
 return r.json();
}
function mode(active){
 activate=active;
 el('activation').hidden=!active;
 form.elements.code.disabled=!active;
 form.elements.password.autocomplete=active?'new-password':'current-password';
 el('heading').textContent=active?'Activate account':'Supplier sign in';
 el('toggle').textContent=active?'Back to login':'Activate account';
 el('submit').textContent=active?'Set password':'Sign in';
 el('notice').textContent=active?'Enter your one-time code and choose a password of 12–128 characters.':'';
}
el('toggle').onclick=()=>mode(!activate);
async function profile(){
 const user=await request('me');
 form.reset();form.hidden=true;el('profile').hidden=false;
 el('company').textContent=user.company_name;
 el('email').textContent=user.email;
 el('details').textContent=[user.country,user.product_category].filter(Boolean).join(' · ');
 document.body.classList.add('signed'); el('workspace').hidden=false; loadBoard();
}
form.onsubmit=async e=>{
 e.preventDefault();el('submit').disabled=true;
 try{
  await request(activate?'activate':'login',Object.fromEntries(new FormData(form)));
  if(activate){form.reset();mode(false);el('notice').textContent='Account activated. Sign in to continue.';}
  else await profile();
 }catch(error){el('notice').textContent=error.message;}
 finally{el('submit').disabled=false;}
};
el('logout').onclick=async()=>{
 try{await request('logout',{});location.reload();}
 catch{el('notice').textContent='Sign out failed. Please retry.';}
};
window.onpageshow=e=>{if(e.persisted)location.reload();};
profile().catch(()=>{});
const escapeText=value=>String(value??'').replace(/[&<>"']/g,c=>'&#'+c.charCodeAt(0)+';');
let board,active=0;
async function loadBoard(message=''){
 try{
  const r=await fetch('/api/partner/board',{cache:'no-store'});
  if(r.status===401)return location.reload();
  if(!r.ok)throw Error();
  board=await r.json();draw();el('notice').textContent=message;
 }catch{el('notice').textContent=message+' Dashboard unavailable. Please refresh.';}
}
el('refresh').onclick=()=>loadBoard();
function draw(){
 const {requests,items,today}=board;
 const lists=[requests.filter(x=>x.kind==='RFQ'),items.filter(x=>x.rfq),items.filter(x=>!x.rfq),requests.filter(x=>x.kind==='Order')];
 const names=['RFQs','Quotations','Catalogues','Purchase orders'];
 el('tabs').innerHTML=names.map((name,i)=>`<button aria-pressed="${i===active}" data-tab="${i}">${name} <b>${lists[i].length}</b></button>`).join('');
 const target=el('records'),h=escapeText;
 target.innerHTML=active===2?`<form id="upload"><h2>Upload product catalogue</h2><label>Title<input name="title" required maxlength="120"></label><label>PDF · up to 1 MiB<input name="pdf" type="file" required accept="application/pdf"></label><button class="primary">Upload PDF</button></form>`:'';
 if(!lists[active].length)target.innerHTML+='<p class="empty">No '+names[active].toLowerCase()+' yet.</p>';
 for(const x of lists[active]){
  const quoted=items.some(q=>q.rfq===x.id&&q.revision===x.revision);
  const expired=x.date&&x.date<today;
  let detail='';
  if(x.kind)detail=`<p>${h(x.quantity)} ${h(x.unit)} · ${x.kind==='RFQ'?'Quote by (UTC)':'Order date / deadline'} · ${h(x.date||'Unspecified')}</p><p>${h(x.specification)}</p>`;
  if(x.price)detail+=`<p>${h(x.currency)} ${h(x.price)} per unit · Freight ${h(x.freight||'unspecified')} ${x.lead?' · Lead time '+h(x.lead):''}</p>`;
  if(active===2)detail+=`<a href="/api/partner/file?id=${encodeURIComponent(x.id)}">Download PDF</a>`;
  if(active===0)detail+=quoted||expired?`<span class="tag">${quoted?'Submitted':'Expired'}</span>`:`<details><summary>Submit quotation</summary><form data-id="${h(x.id)}" data-version="${x.revision}" class="fields">
  <label>Unit price<input name="price" type="number" min="0.0001" step="0.0001" required></label>
  <label>Currency<select name="currency"><option>USD</option><option>EUR</option><option>GBP</option><option>CAD</option><option>CNY</option></select></label>
  <label>Total freight<input name="freight" type="number" min="0" step="0.01" required></label>
  <label>Lead time<input name="lead" maxlength="120" required></label>
  <label class="wide">Payment and delivery terms<textarea name="terms" maxlength="300"></textarea></label>
  <button class="primary">Submit quotation</button></form></details>`;
  target.insertAdjacentHTML('beforeend',`<article><h2>${h(x.title)}</h2><p>${h(x.rfq||x.id)} ${x.revision?' · v'+x.revision:''} · ${h(x.recorded||x.created)} UTC</p><p>${h(x.terms)}</p>${detail}</article>`);
 }
}
el('tabs').onclick=e=>{const b=e.target.closest('button');if(b){active=Number(b.dataset.tab);draw();}};
el('records').onsubmit=async e=>{
 e.preventDefault();
 const f=e.target,body=Object.fromEntries(new FormData(f)),upload=f.id==='upload',button=f.querySelector('button');
 const note=document.createElement('p');note.setAttribute('role','status');f.append(note);
 button.disabled=true;
 try{
  if(upload&&body.pdf.size>1048576)throw Error('PDF limit is 1 MiB.');
  const r=await fetch('/api/partner/'+(upload?'upload?title='+encodeURIComponent(body.title):'quote'),{
    method:'POST',headers:{'Content-Type':upload?'application/pdf':'application/json'},
    body:upload?body.pdf:JSON.stringify({...body,id:f.dataset.id,revision:Number(f.dataset.version)})});
  if(r.status===401)return location.reload();
  if(!r.ok)throw Error((await r.json()).error);
  active=upload?2:1;
  await loadBoard(upload?'Catalogue uploaded.':'Quotation submitted.');
 }catch(error){note.textContent=error.message;button.disabled=false;}
};

