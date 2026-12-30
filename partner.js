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
 el('notice').textContent='Signed in to your supplier profile.';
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
