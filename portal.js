'use strict';
const $=id=>document.getElementById(id);
const esc=x=>String(x??'').replace(/[&<>"']/g,c=>'&#'+c.charCodeAt(0)+';');
const names={Dashboard:'Dashboard',Suppliers:'Supplier directory',Verified:'Verified contacts',Unverified:'Unverified contacts',Restricted:'Restricted contacts',RFQ:'RFQs',Quotation:'Quotations',Catalogue:'Product catalogues',Order:'Purchase orders',Communication:'Communications',History:'WhatsApp activity',Reports:'Reports',Staff:'Staff roles',Audit:'Audit log',AllContacts:'All Contacts'};
const groups={Workspace:['Dashboard','Suppliers','AllContacts','Verified','Unverified','Restricted'],Procurement:['RFQ','Quotation','Catalogue','Order','Communication','History'],Administration:['Reports','Staff','Audit']};
const paths=[
'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',
'M4 21V3h11v18M15 9h5v12M2 21h20M8 7h3M8 11h3M8 15h3',
'M14 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0M2 21v-2q0-5 8-5l3 1M15 18l2 2 5-6',
'M14 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0M2 21v-2q0-5 8-5l3 1M18 13v4m0 3v1',
'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M6 6l12 12',
'M5 3h10l4 4v14H5zM9 10h6M9 14h6M9 18h3',
'M4 5h16v14H4zM8 10h2v3H8l2-4M14 10h2v3h-2l2-4',
'M3 4l9 2 9-2v15l-9 2-9-2zM12 6v15',
'M2 4h3l3 12h11l3-9H6M9 20h1M18 20h1',
'M3 4h18v13H9l-6 4zM7 9h10M7 13h6',
'M3 12a9 9 0 1 1 4 7l-4 2 1-5zM12 7v5l3 2',
'M4 3v18h17M9 16v-5M14 16V5M19 16V9',
'M12 3l8 3v6q0 6-8 10-8-4-8-10V6zM8 12l3 3 5-6',
'M4 6v5h5M4 11a9 9 0 1 1 2 7M12 7v6l4 2',
'M5 3h14v18H5zM2 7h3M2 12h3M2 17h3M15 8a3 3 0 1 1-6 0 3 3 0 0 1 6 0M8 17v-1q0-3 4-3t4 3v1'];
const icon=k=>`<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${paths[Object.keys(names).indexOf(k)]}"/></svg>`;
$('nav').innerHTML=Object.entries(groups).map(([g,keys])=>'<strong>'+g+'</strong>'+keys.map(k=>`<a href="#${k}">${icon(k)}${names[k]}</a>`).join('')).join('');
let view,page,rows,stages,serial=0;
let contactFilters={},knownProviders=[],providerCatalogue=null,cataloguePending=false,catalogueStats=null,catalogueKey='',catalogueRequest=0,catalogueFailed=false;
let domainCounts=new Map(),brandCounts=new Map();
const catalogueCache=new Map();
const facetKeys=['q','status','source','verificationCheck','emailPrefix','domainSuffix','emailKeyword','keywordMode','excludeEmailKeyword','excludeKeywordMode','excludeEmailPrefix','excludeDomainSuffix','country','category','company','title','excludeProviders','excludeDomains'];
const catalogueParams=()=>Object.fromEntries([['view','AllContacts'],['format','providers'],...facetKeys.filter(k=>contactFilters[k]).map(k=>[k,contactFilters[k]])]);
const catalogueScope=()=>new URLSearchParams(catalogueParams()).toString();
const displayCount=n=>n==null?'—':n.toLocaleString();
function selectedEmailCount(keys){
 if(!catalogueStats||!providerCatalogue)return null;
 if(!keys.length)return catalogueStats.total;
 const chosen=new Set(keys),known=new Set(knownProviders.flatMap(p=>p.domains)),included=new Set(),terms=[];
 if(chosen.has('known:all')&&chosen.has('others'))return catalogueStats.total;
 if(chosen.has('known:all'))for(const d of known)included.add(d);
 for(const key of chosen){
   if(key.startsWith('brand:')){
     const p=knownProviders.find(p=>'brand:'+p.aliases[0]===key);
     for(const domain of p?.domains||[])included.add(domain);
   }else if(key.startsWith('domain:'))included.add(key.slice(7));
   else if(key.startsWith('match:')){
     const term=key.slice(6);terms.push(term);
     for(const p of knownProviders)if(matchesProvider(p,term))for(const domain of p.domains)included.add(domain);
   }
 }
 return providerCatalogue.reduce((n,d)=>n+((included.has(d.domain)||(chosen.has('others')&&!known.has(d.domain))||terms.some(term=>d.domain.includes(term)))?d.contacts:0),0);
}
// Pages/browser caches can briefly serve the previous HTML with the newer script.
 // Mount the added controls when needed so both versions remain usable.
function ensureProviderCountMarkup(){
 const targets=[['selectAllProviders','allProviderCount'],['selectAllKnownProviders','knownProviderCount'],['selectAllMatchingProviders','matchingProviderCount'],['selectOtherProviders','otherProviderCount']];
 for(const [control,id] of targets){
   const el=$(control),parent=control==='selectOtherProviders'?el?.parentElement:el;
   if(!parent||$(id))continue;
   const badge=document.createElement('span');badge.id=id;badge.className='provider-count';badge.textContent='—';
   parent.append(' ',badge);
 }
 const selected=$('providerSelected');
 if(selected&&!$('providerCountsStatus')){
   const row=document.createElement('div'),status=document.createElement('span'),refresh=document.createElement('button');
   row.className='provider-count-status';status.id='providerCountsStatus';status.setAttribute('role','status');status.textContent='Loading provider counts…';
   refresh.id='refreshProviderCounts';refresh.type='button';refresh.textContent='Refresh counts';
   row.append(status,refresh);selected.before(row);
 }
 for(const box of document.querySelectorAll('input[name=excludeProvider]')){
   if(box.parentElement.querySelector('[data-exclude-count]'))continue;
   const badge=document.createElement('span');badge.className='provider-count exclude-count';badge.dataset.excludeCount=box.value;badge.textContent='—';box.parentElement.append(' ',badge);
 }
}
ensureProviderCountMarkup();
function ensureVerificationFilters(){
 const grid=document.querySelector('.contact-filter-grid');
 if(!grid)return;
 for(const [name,label,options] of [
   ['source','Source',[['','All sources'],['apify','Apify']]],
   ['verificationCheck','Verification check',[['','All results'],['risk','Potentially invalid'],['format_review','Format needs review'],['route','Mail route found'],['pending','DNS check pending'],['unknown','DNS inconclusive']]]
 ]){
   if(grid.querySelector('select[name="'+name+'"]'))continue;
   const el=document.createElement('label'),select=document.createElement('select');el.textContent=label;select.name=name;
   for(const [value,text] of options){const option=document.createElement('option');option.value=value;option.textContent=text;select.append(option);}
   el.append(select);grid.append(el);
 }
}
ensureVerificationFilters();
function ensureAffixFilters(){
 const grid=document.querySelector('.contact-filter-grid');
 if(!grid)return;
 for(const [name,label,placeholder,title] of [
  ['emailPrefix','Email prefix','sales@, info@','Match email beginnings; separate multiple prefixes with commas'],
  ['domainSuffix','Domain suffix','.cn, .de, .edu, .org','Match domain endings; separate multiple suffixes with commas']
 ]){
  if(grid.querySelector('input[name="'+name+'"]'))continue;
  const el=document.createElement('label'),input=document.createElement('input');el.textContent=label;
  input.name=name;input.maxLength=1500;input.placeholder=placeholder;input.title=title;input.autocomplete='off';input.spellcheck=false;
  el.append(input);grid.append(el);
 }
}
ensureAffixFilters();
function ensureKeywordFilters(){
 const grid=document.querySelector('.contact-filter-grid');if(!grid)return;
 if(!grid.querySelector('input[name="emailKeyword"]')){
   const label=document.createElement('label'),input=document.createElement('input');
   label.textContent='Email keyword';input.name='emailKeyword';input.maxLength=500;input.placeholder='machine, motor';input.autocomplete='off';input.spellcheck=false;
   input.title='Search for literal keywords in email addresses; separate multiple keywords with commas';
   label.append(input);grid.append(label);
 }
 if(!grid.querySelector('select[name="keywordMode"]')){
   const label=document.createElement('label'),select=document.createElement('select');label.textContent='Keyword match';select.name='keywordMode';
   for(const [value,text] of [['both','Both local part and domain'],['either','Either local part or domain'],['local','Local part only (before @)'],['domain','Domain only (after @)']]){
     const option=document.createElement('option');option.value=value;option.textContent=text;select.append(option);
   }
   label.append(select);grid.append(label);
 }
}
ensureKeywordFilters();
function ensureExclusionFilters(){
 const grid=document.querySelector('.contact-filter-grid');if(!grid)return;
 for(const [name,label,placeholder,maxLength] of [
  ['excludeEmailKeyword','Exclude keyword','spam, freelance',500],
  ['excludeEmailPrefix','Exclude prefix','sales@, info@',1500],
  ['excludeDomainSuffix','Exclude suffix','.edu, .org',1500]
 ]){
  if(grid.querySelector('input[name="'+name+'"]'))continue;
  const el=document.createElement('label'),input=document.createElement('input');
  el.textContent=label;input.name=name;input.placeholder=placeholder;input.maxLength=maxLength;input.autocomplete='off';input.spellcheck=false;
  el.append(input);grid.append(el);
 }
 if(!grid.querySelector('select[name="excludeKeywordMode"]')){
  const el=document.createElement('label'),select=document.createElement('select');el.textContent='Exclude keyword match';select.name='excludeKeywordMode';
  for(const [value,text] of [['either','Either local part or domain'],['both','Both local part and domain'],['local','Local part only (before @)'],['domain','Domain only (after @)']]){
   const option=document.createElement('option');option.value=value;option.textContent=text;select.append(option);
  }
  el.append(select);grid.append(el);
 }
}
ensureExclusionFilters();
const statsNote=$('statsNote')||document.createElement('p');
if(!statsNote.isConnected){statsNote.id='statsNote';$('stats').after(statsNote);}
const baseStatsNote='Email totals are unique across all contact sources. Verified refers to existing business-contact evidence, not mailbox deliverability. Restricted emails are counted separately.';
statsNote.hidden=true;statsNote.textContent=baseStatsNote;
function countText(id,value){const el=$(id);if(el)el.textContent=displayCount(value);}
function updateProviderCountBadges(){
 countText('allProviderCount',catalogueStats?.total);
 countText('knownProviderCount',catalogueStats?.known);
 countText('otherProviderCount',catalogueStats?.others);
 const term=providerSearchTerm();
 countText('matchingProviderCount',term?selectedEmailCount(['match:'+term]):null);
 for(const el of document.querySelectorAll('[data-exclude-count]'))el.textContent=displayCount(catalogueStats?brandCounts.get(el.dataset.excludeCount)??0:null);
 if($('refreshProviderCounts'))$('refreshProviderCounts').disabled=cataloguePending;
 if($('providerCountsStatus'))$('providerCountsStatus').textContent=catalogueStats?'Counts reflect the applied filters.':catalogueFailed?'Counts unavailable. Use Refresh counts to retry.':'Loading provider counts…';
}
function installCatalogue(data){
 providerCatalogue=data.domains;catalogueStats=data.stats;
 domainCounts=new Map(data.domains.map(d=>[d.domain,d.contacts]));
 brandCounts=new Map(data.providers.map(p=>[p.aliases[0],p.contacts]));
 knownProviders=data.providers;
}
function prepareProviderCatalogue(){
 const key=catalogueScope();
 if(catalogueKey===key)return;
 catalogueKey=key;catalogueRequest++;cataloguePending=false;catalogueFailed=false;providerCatalogue=null;catalogueStats=null;domainCounts=new Map();brandCounts=new Map();
 const cached=catalogueCache.get(key);
 if(cached)installCatalogue(cached);
 providerSuggestions();showProviderSelections();
}
const selectedProviders=new Map();
const providerSelection=()=>JSON.stringify([...selectedProviders.keys()].sort());
const providerTerm=()=>selectedProviders.size?'':$('providerSearch').value.trim();
const providerSearchTerm=()=>$('providerSearch').value.trim().toLowerCase().replace(/^@/,'');
const matchesProvider=(p,term)=>[p.name,...p.aliases,...p.domains].some(x=>x.toLowerCase().includes(term));
function addProviderSelection(key,name){
 if(!selectedProviders.has(key)&&(selectedProviders.size>=100||JSON.stringify([...selectedProviders.keys(),key]).length>6000)){
   alert('Select up to 100 individual or bulk options. Remove a selection to add another.');return false;
 }
 selectedProviders.set(key,name);return true;
}
function bulkCovered(choice){
 const brand=choice.key.startsWith('brand:')?knownProviders.find(p=>'brand:'+p.aliases[0]===choice.key):null;
 const domain=choice.key.startsWith('domain:')?choice.key.slice(7):'';
 const domainBrand=domain?knownProviders.find(p=>p.domains.includes(domain)):null;
 if(selectedProviders.has('known:all')&&(brand||domainBrand))return true;
 if(selectedProviders.has('others')&&domain&&!domainBrand)return true;
 for(const key of selectedProviders.keys())if(key.startsWith('match:')){
   const term=key.slice(6);
   if((brand&&matchesProvider(brand,term))||(domainBrand&&matchesProvider(domainBrand,term))||(domain&&domain.includes(term)))return true;
 }
 return false;
}
function syncProviderPending(){
 if(view!=='AllContacts')return;
 const pending=JSON.stringify(readContactFilters())!==JSON.stringify(contactFilters);
 $('providerPending').hidden=!pending;
 for(const a of $('actions').querySelectorAll('a[data-contact-export]'))a.hidden=pending;
 const count=$('matchingEmailCount');
 if(count)count.textContent=(pending?'Last applied: ':'Matching emails: ')+count.dataset.total+(pending?' — apply filters to update':'');
}
function showProviderSelections(){
 $('selectOtherProviders').checked=selectedProviders.has('others');
 $('selectAllKnownProviders').disabled=selectedProviders.has('known:all');
 $('selectAllProviders').disabled=selectedProviders.has('known:all')&&selectedProviders.has('others');
 const wrap=$('providerSelected');
 wrap.replaceChildren();
 const count=document.createElement('span');
 count.className='selection-count';
 const emails=selectedEmailCount([...selectedProviders.keys()]);
 count.textContent=selectedProviders.size?selectedProviders.size+' selected'+(emails==null?' · counting emails…':' · '+displayCount(emails)+' unique emails'):'No providers selected'+(emails==null?' — all included.':' · '+displayCount(emails)+' emails available');
 wrap.append(count);
 for(const [key,name] of selectedProviders){
   const b=document.createElement('button');b.type='button';b.textContent=name+' ×';b.setAttribute('aria-label','Remove '+name);
   b.onclick=()=>{selectedProviders.delete(key);showProviderSelections();providerSuggestions();syncProviderPending();};
   wrap.append(b);
 }
}
function providerSuggestions(){
 const term=providerSearchTerm();
 updateProviderCountBadges();
 $('selectAllMatchingProviders').disabled=!term||selectedProviders.has('match:'+term);
 const brands=knownProviders.filter(p=>!term||matchesProvider(p,term));
 const domainMatches=(providerCatalogue||[]).filter(p=>p.selectable&&(!term||p.domain.includes(term))).slice(0,term?60:20);
 const choices=brands.map(p=>({key:'brand:'+p.aliases[0],name:p.name,detail:p.domains.slice(0,3).join(', ')+(p.domains.length>3?' …':''),contacts:catalogueStats?(brandCounts.get(p.aliases[0])??0):null}));
 const exactDomain=/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(term);
 if(term&&exactDomain&&!domainMatches.some(p=>p.domain===term))choices.push({key:'domain:'+term,name:term,detail:'Exact domain',contacts:catalogueStats?(domainCounts.get(term)??0):null});
 for(const p of domainMatches)choices.push({key:'domain:'+p.domain,name:p.domain,detail:'Exact domain',contacts:p.contacts});
 const list=$('providerOptions');
 list.replaceChildren();
 for(const choice of choices){
   const label=document.createElement('label'),box=document.createElement('input'),name=document.createElement('span'),title=document.createElement('span'),labelText=document.createElement('span'),badge=document.createElement('span'),detail=document.createElement('small');
   const covered=bulkCovered(choice);
   box.type='checkbox';box.value=choice.key;box.checked=selectedProviders.has(choice.key)||covered;box.disabled=covered;
   name.className='provider-option-main';title.className='provider-option-title';labelText.className='provider-option-name';badge.className='provider-count';
   labelText.textContent=choice.name;badge.textContent=displayCount(choice.contacts);
   badge.setAttribute('aria-label',choice.contacts==null?'Count unavailable':choice.contacts+' available emails');
   title.append(labelText,badge);detail.textContent=choice.detail+(covered?' · included by bulk selection':'');name.append(title,detail);
   box.setAttribute('aria-label',choice.name+(choice.key.startsWith('domain:')?' (exact domain)':''));
   box.onchange=()=>{
     if(box.checked){
       if(!addProviderSelection(choice.key,choice.name)){box.checked=false;return;}
     }else selectedProviders.delete(choice.key);
     showProviderSelections();syncProviderPending();
   };
   label.append(box,name);list.append(label);
 }
 if(!choices.length){const note=document.createElement('span');note.className='selection-info';note.textContent=cataloguePending?'Loading email domains…':'No matching options. Try a provider name or an exact email domain.';list.append(note);}
}
async function loadProviderCatalogue(force=false){
 if(view!=='AllContacts')return;
 prepareProviderCatalogue();
 if(cataloguePending||(!force&&providerCatalogue))return;
 const key=catalogueKey,request=++catalogueRequest;
 cataloguePending=true;catalogueFailed=false;
 providerSuggestions();
 try{
   const data=await api(catalogueParams());
   if(request!==catalogueRequest||key!==catalogueScope())return;
   catalogueCache.delete(key);catalogueCache.set(key,data);
   if(catalogueCache.size>3)catalogueCache.delete(catalogueCache.keys().next().value);
   installCatalogue(data);
 }catch{
   if(request===catalogueRequest){catalogueFailed=true;providerCatalogue=null;catalogueStats=null;}
 }finally{
   if(request===catalogueRequest){cataloguePending=false;providerSuggestions();showProviderSelections();}
 }
}
if($('refreshProviderCounts'))$('refreshProviderCounts').onclick=()=>loadProviderCatalogue(true);
function resetProviders(){
 selectedProviders.clear();$('providerSearch').value='';showProviderSelections();providerSuggestions();syncProviderPending();
}
$('providerSearch').addEventListener('input',()=>{providerSuggestions();syncProviderPending();});
$('providerSearch').addEventListener('focus',()=>{providerSuggestions();loadProviderCatalogue();});
$('clearIncludedProviders').onclick=resetProviders;
$('selectAllProviders').onclick=()=>{
 selectedProviders.clear();selectedProviders.set('known:all','All known providers');selectedProviders.set('others','Others (unrecognized domains)');
 showProviderSelections();providerSuggestions();syncProviderPending();
};
$('selectAllKnownProviders').onclick=()=>{
 if(addProviderSelection('known:all','All known providers')){showProviderSelections();providerSuggestions();syncProviderPending();}
};
$('selectAllMatchingProviders').onclick=()=>{
 const term=providerSearchTerm();
 if(term&&addProviderSelection('match:'+term,'All matching: '+term)){showProviderSelections();providerSuggestions();syncProviderPending();}
};
$('selectOtherProviders').onchange=e=>{
 if(e.target.checked){if(!addProviderSelection('others','Others (unrecognized domains)'))e.target.checked=false;}
 else selectedProviders.delete('others');
 showProviderSelections();providerSuggestions();syncProviderPending();
};

function readContactFilters(){
 const form=new FormData($('contactsFilters')),excludeProviders=form.getAll('excludeProvider').join(',');
 form.delete('excludeProvider');
 return {q:$('query').value,...Object.fromEntries(form),excludeProviders,includeProviders:providerSelection(),provider:providerTerm()};
}
function applyContactFilters(){
 contactFilters=readContactFilters();
 $('providerPending').hidden=true;page=1;load();
}
async function api(params,body){
 // Only retry safe reads. Never replay a supplier/procurement mutation.
 const attempts=body?1:3;
 let lastError;
 for(let attempt=0;attempt<attempts;attempt++){
  let r;
  try{
   r=await fetch('/api/procurement?'+new URLSearchParams(params),{cache:'no-store',...(body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{})});
  }catch(error){
   lastError=error;
   if(attempt+1===attempts)throw error;
   await new Promise(resolve=>setTimeout(resolve,350*(2**attempt)));continue;
  }
  if(r.status===401||r.status===403){$('editor').close();$('identity').textContent='';throw Error('Sign in as an administrator on the Solvanta administrator portal.');}
  if(!body&&[429,502,503,504].includes(r.status)&&attempt+1<attempts){
   const retryAfter=Number(r.headers.get('Retry-After'));
   await new Promise(resolve=>setTimeout(resolve,Math.max(350*(2**attempt),Number.isFinite(retryAfter)?Math.min(5000,retryAfter*1000):0)));
   continue;
  }
  const data=await r.json();
  if(!r.ok)throw Error(data.error||'Request failed');
  return data;
 }
 throw lastError||Error('Request failed');
}
const headings={format_review:'Email format',dns_status:'DNS / MX result',provider:'Email provider / domain',company_name:'Supplier',contact_name:'Name',phone_e164:'Phone',product_category:'Category',procurement_status:'Status',general_email:'Company email',recorded:'Updated (UTC)',kind:'Type',state:'Status',title:'Subject',revision:'Version',created_at:'Time (UTC)',date:'Due / valid until'};
const columns={
 AllContacts:['email','provider','company_name','contact_name','job_title','country','product_category','phone_e164','status','evidence','format_review','dns_status'],
 Suppliers:['company_name','id','country','product_category','procurement_status','general_email'],
 Staff:['email','role','active'],Reports:['kind','state','records','suppliers'],
 Verified:['contact_name','company_name','job_title','email','phone_e164','evidence'],Restricted:['company_name','contact_name','job_title','email','phone_e164','evidence'],
 History:['company_name','created_at','direction','message_type'],
 Audit:['title','company_name','kind','revision','email','recorded'],
 Dashboard:['title','company_name','kind','state','recorded'],
 Quotation:['title','company_name','price','currency','quantity','date','state'],
 Order:['title','company_name','price','currency','quantity','state'],
 RFQ:['title','company_name','quantity','date','state'],
 Catalogue:['title','company_name','link','state'],Communication:['title','company_name','channel','recorded','state']
};
columns.Unverified=columns.Verified;
function cell(r,k){
 if(k==='active')return r.active?'Active':'Inactive';
 if(k==='link'&&/^https:\/\//i.test(r.link))return `<a target="_blank" rel="noopener noreferrer" href="${esc(r.link)}">Open ↗</a>`;
 const value=esc((view==='AllContacts'?(r[k]||'—'):(r[k]??'—')));
 if(k==='status'&&['Verified','Unverified','Restricted'].includes(r[k]))return '<span class="contact-status '+r[k].toLowerCase()+'">'+value+'</span>';
 return ['state','procurement_status','role'].includes(k)?'<span class="tag">'+value+'</span>':value;
}
async function load(){
 const ticket=++serial;
 if(view==='AllContacts')prepareProviderCatalogue();
 for(const id of ['stats','shortcuts','actions','pager','content'])$(id).replaceChildren();
 statsNote.hidden=true;statsNote.textContent=baseStatsNote;
 $('title').textContent=names[view];
 $('heading').textContent=({Dashboard:'Recent procurement activity',Reports:'Pipeline by status',Audit:'Record revisions',Communication:'Drafts and internal notes',History:'Verified contacts · message metadata'})[view]||names[view];
 $('content').textContent='Loading…';
 try{
 const params=view==='AllContacts'?{view,page,...contactFilters}:{view,page,q:$('query').value};
 const data=await api(params);
 if(ticket!==serial)return;
 stages=data.stages;
 rows=data.rows.map(r=>({...r,...JSON.parse(r.details||'{}')}));
 $('identity').textContent=data.user;
 if(data.stats){
   const contactKeys=['AllContacts','Verified','Unverified','Restricted'];
   const statNames={AllContacts:'Total unique emails',Verified:'Verified emails',Unverified:'Unverified emails',Restricted:'Restricted emails',Suppliers:'Total suppliers',RFQ:'Active RFQs',Quotation:'Active quotations'};
   $('stats').innerHTML=[...contactKeys,'Suppliers','RFQ','Quotation'].filter(k=>Object.hasOwn(data.stats,k)).map(k=>{
     const n=data.stats[k],href=['Verified','Unverified','Restricted'].includes(k)?'#AllContacts?status='+k:'#'+k;
     return `<a href="${href}" class="stat-${k}">${icon(k)}${statNames[k]}<b>${Number.isFinite(n)?n.toLocaleString():'—'}</b></a>`;
   }).join('');
   statsNote.hidden=!Object.hasOwn(data.stats,'AllContacts');
   if(data.dnsVerification){const d=data.dnsVerification;statsNote.textContent=baseStatsNote+' DNS domain checks: '+displayCount(d.completed)+' of '+displayCount(d.domains)+' complete; '+displayCount(d.flagged)+' flagged for review.';}
 }
 if(view==='Dashboard')$('shortcuts').innerHTML=['Quotation','Catalogue','Order','Communication'].map(k=>`<button data-new="${k}">${icon(k)}${({Quotation:'Log quotation',Catalogue:'Add catalogue',Order:'Draft order',Communication:'Write draft'})[k]}</button>`).join('');
 if(stages[view]||view==='Dashboard')$('actions').innerHTML=`<button class="primary" data-new="${view==='Dashboard'?'RFQ':view}">＋ New ${view==='Dashboard'?'RFQ':view}</button>`;
 if(['Suppliers','Staff','Verified','Unverified','Restricted'].includes(view))$('actions').innerHTML=`<a class="btn" href="/admin#${view==='Staff'?'staff':'suppliers'}Tab">Manage in admin ↗</a>`;
 if(['Dashboard','Quotation','Catalogue'].includes(view))$('actions').innerHTML+='<button id="inbox">Supplier submissions</button>';
 if(view==='Verified')$('actions').innerHTML+='<button id="access">Supplier access</button>';
 if(view==='AllContacts'){
   if(!catalogueStats)knownProviders=data.providers||knownProviders;providerSuggestions();showProviderSelections();loadProviderCatalogue();
   const link=format=>'/api/procurement?'+new URLSearchParams({view,...contactFilters,format,expectedTotal:data.total});
   $('actions').innerHTML='<span id="matchingEmailCount" class="contact-match-total" role="status" data-total="'+esc(data.total.toLocaleString())+'"></span><a class="btn" data-contact-export data-total="'+data.total+'" href="'+esc(link('csv'))+'">Export CSV</a><a class="btn" data-contact-export data-total="'+data.total+'" href="'+esc(link('txt'))+'">Export TXT</a>';
   syncProviderPending();
 }
 if(view==='Reports'&&rows.length)$('actions').innerHTML='<button id="download">Export CSV</button>';
 const keys=columns[view],editable=!!rows[0]?.details;
 $('content').innerHTML=rows.length?`<table><thead><tr>${keys.map(k=>'<th>'+(headings[k]||k.replaceAll('_',' ')).replace(/^./,s=>s.toUpperCase())+'</th>').join('')}${editable?'<th>Details</th>':''}</tr></thead><tbody>${rows.map((r,i)=>'<tr>'+keys.map(k=>'<td>'+cell(r,k)+'</td>').join('')+(editable?'<td><button data-row="'+i+'">'+(view==='Audit'?'View':'Open')+'</button></td>':'')+'</tr>').join('')}</tbody></table>`:`<div class="empty">${view==='Dashboard'&&!$('query').value?'No activity yet. Create an RFQ or log a quotation to get started.':'No matching records.'}</div>`;
 $('pager').innerHTML=`${view==='AllContacts'?data.total.toLocaleString()+' unique emails':data.total+' records'} · Page ${page} ${page>1?'<button id="prev">Previous</button>':''}${data.total>page*25?'<button id="next">Next</button>':''}`;
 }catch(e){if(ticket===serial)$('content').innerHTML='<div class="empty">'+esc(e.message)+' <a href="/admin">Logistics admin →</a></div>';}
}
const fields={
 RFQ:['quantity','unit','date','terms','specification'],Quotation:['quantity','unit','price','currency','freight','moq','lead','date','terms'],
 Catalogue:['link'],Order:['quantity','unit','price','currency','freight','date','terms','specification'],Communication:['channel']};
const labels={specification:'Supplier specifications',title:'Product or subject',quantity:'Quantity',unit:'Unit of measure',price:'Unit price',date:'Deadline / validity',freight:'Freight cost',lead:'Lead time',moq:'Minimum order',terms:'Delivery and payment terms',link:'Catalogue URL (HTTPS)',reference:'Related reference',notes:'Internal notes',state:'Status',currency:'Currency',channel:'Channel'};
function edit(kind,r={}){
 const d=$('editor'),locked=view==='Audit';
 const choices={state:stages[kind],currency:['USD','GBP','EUR','CNY','CAD'],channel:['Email','WhatsApp','Meeting','Phone']};
 const field=k=>{
 const required=['title','quantity','unit','price','link'].includes(k)||(kind==='Communication'&&k==='notes');
 const attrs='name="'+k+'" '+(required?'required':'')+(locked?' disabled':'');
 const el=choices[k]?`<select ${attrs}>${choices[k].map(o=>'<option '+(o===r[k]?'selected':'')+'>'+o+'</option>').join('')}</select>`:k==='notes'?`<textarea ${attrs} maxlength="4000">${esc(r[k])}</textarea>`:`<input ${attrs} type="${k==='date'?'date':k==='link'?'url':'text'}" maxlength="${k==='link'?1500:150}" value="${esc(r[k])}">`;
 return `<label class="${['notes','link','terms'].includes(k)?'wide':''}">${labels[k]}${required?' *':''}${el}</label>`;
 };
 d.innerHTML=`<div class="line"><h2 id="dialogTitle">${kind} · ${r.id?'v'+r.revision:'New'}</h2><button id="close">Close</button></div><p>Shared RFQ and Shared order publish to this supplier. Notes remain private. No email or payment.</p><form id="record"><div class="fields">${r.id?'<b class="wide">'+esc(r.company_name)+'</b><span class="wide">ID '+esc(r.id)+'</span>':'<label class="wide">Find supplier<input id="lookup" type="search" placeholder="Search by company"></label><label class="wide">Supplier *<select required name="supplier_id" id="options"></select></label>'}${['title','state',...fields[kind],'reference','notes'].map(field).join('')}</div><p role="alert" id="error"></p>${locked?'':'<button class="primary">Save record</button>'}</form>`;
 $('close').onclick=()=>d.close();
 d.showModal();
 const form=$('record');
 if(!r.id){
 const input=$('lookup'),options=$('options');
 let timer,version=0;
 async function find(){
 const v=++version;
 options.innerHTML='<option value="">Searching…</option>';
 try{const data=await api({view:'Suppliers',q:input.value});
 if(v===version)options.innerHTML='<option value="">'+(data.total?'Select supplier ('+data.rows.length+' of '+data.total+')':'No suppliers found')+'</option>'+data.rows.map(s=>`<option value="${esc(s.id)}">${esc(s.company_name)} · ${esc(s.country)}</option>`).join('');
 }catch(e){options.innerHTML='<option value="">Search failed</option>';}
 }
 input.oninput=()=>{version++;options.replaceChildren();clearTimeout(timer);timer=setTimeout(find,250);};find();
 }
 form.onsubmit=async e=>{
 e.preventDefault();if(locked)return;
 const btn=form.querySelector('button');btn.disabled=true;
 try{await api({},{kind,id:r.id,revision:r.revision,supplier_id:r.supplier_id,...Object.fromEntries(new FormData(form))});d.close();page=1;$('query').value='';load();}
 catch(err){form.querySelector('#error').textContent=err.message;btn.disabled=false;}
 };
}
let exportRunning=false;
document.addEventListener('click',async e=>{
 const link=e.target.closest('a[data-contact-export]');if(!link)return;
 const expected=Number(link.dataset.total);
 if(expected<=10000)return;
 e.preventDefault();
 if(exportRunning)return;
 if(!window.showSaveFilePicker||!navigator.storage?.getDirectory){alert('Large randomized exports require Chrome or Edge with local file storage available.');return;}
 const url=new URL(link.href),format=url.searchParams.get('format');
 exportRunning=true;
 let writer,root,tempName;
 const progress=document.createElement('p');progress.className='contact-match-total';progress.setAttribute('role','status');
 $('actions').after(progress);progress.textContent='Preparing '+format.toUpperCase()+' export…';
 try{
   const handle=await window.showSaveFilePicker({suggestedName:'solvanta-all-contacts.'+format,types:[{description:format.toUpperCase()+' file',accept:{[format==='csv'?'text/csv':'text/plain']:['.'+format]}}]});
   writer=await handle.createWritable();
   const {writeRandomizedExport,createExportBatchFetcher}=await import('/randomized-export.js?v=2');
   root=await navigator.storage.getDirectory();
   tempName='solvanta-export-'+crypto.randomUUID();
   const directory=await root.getDirectoryHandle(tempName,{create:true});
   url.searchParams.set('batch','1');url.searchParams.set('records','1');url.searchParams.set('sort','email-asc');
   let collected=0;
   const fetchBatch=createExportBatchFetcher({url,onRetry:({attempt,maxAttempts,reason,batchSize,delay})=>{
      progress.textContent='Retrying interrupted '+format.toUpperCase()+' batch ('+reason+', '+attempt+'/'+maxAttempts+', '+batchSize.toLocaleString()+' records) in '+Math.ceil(delay/1000)+'s. Collected '+collected.toLocaleString()+' / '+expected.toLocaleString()+'.';
   }});
   const total=await writeRandomizedExport({directory,writer,expected,fetchBatch,
     onProgress:(phase,count,expected)=>{
       if(phase==='collect')collected=count;
       progress.textContent=(phase==='collect'?'Collecting and mixing ':'Saving randomized ')+format.toUpperCase()+': '+count.toLocaleString()+' / '+expected.toLocaleString()+' emails.';
     }
   });
   await writer.close();writer=null;
   progress.textContent='Export complete: '+total.toLocaleString()+' unique emails ('+format.toUpperCase()+').';
 }catch(error){
   if(writer)try{await writer.abort();}catch{}
   progress.textContent=error.name==='AbortError'?'Export cancelled.':'Export not saved: '+error.message;
 }finally{
   if(root&&tempName)try{await root.removeEntry(tempName,{recursive:true});}catch{console.warn('Temporary export cleanup was not completed.');}
   exportRunning=false;
 }
});
document.addEventListener('click',e=>{
 const b=e.target.closest('button');if(!b)return;
 if(b.dataset.new)edit(b.dataset.new);
 if(b.dataset.row!==undefined){const r=rows[b.dataset.row];edit(r.kind,r);}
 if(['next','prev'].includes(b.id)){page+=b.id==='next'?1:-1;load();}
 if(b.id==='download'){
 const a=document.createElement('a'),keys=columns.Reports;
 a.href=URL.createObjectURL(new Blob([[keys,...rows.map(r=>keys.map(k=>r[k]))].map(line=>line.join(',')).join('\r\n')],{type:'text/csv'}));
 a.download='solvanta-pipeline.csv';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000);
 }
});
$('search').onsubmit=e=>{e.preventDefault();if(view==='AllContacts')applyContactFilters();else{page=1;load();}};
$('contactsFilters').addEventListener('input',syncProviderPending);
$('contactsFilters').addEventListener('change',syncProviderPending);
$('query').addEventListener('input',syncProviderPending);
$('contactsFilters').onsubmit=e=>{e.preventDefault();applyContactFilters();};
$('resetContactFilters').onclick=()=>{$('contactsFilters').reset();$('query').value='';resetProviders();applyContactFilters();};
$('exit').onclick=async()=>{try{const r=await fetch('/api/auth/logout',{method:'POST'});if(!r.ok)throw Error();location.replace('/admin');}catch{alert('Sign out failed. Please retry.');}};
function route(){
 $('editor').close();const [routeName,routeQuery='']=location.hash.slice(1).split('?');view=routeName;if(!Object.hasOwn(names,view))view='Dashboard';
 document.querySelectorAll('nav a').forEach(a=>a.toggleAttribute('aria-current',a.hash==='#'+view));
 page=1;$('query').value='';contactFilters={};$('contactsFilters').reset();resetProviders();$('contactsFilters').hidden=view!=='AllContacts';
 $('query').placeholder=view==='AllContacts'?'Search all contacts':'Search records';
 $('query').setAttribute('aria-label',$('query').placeholder);
 const routeStatus=new URLSearchParams(routeQuery).get('status');
 if(view==='AllContacts'&&['Verified','Unverified','Restricted'].includes(routeStatus)){
   $('contactsFilters').elements.status.value=routeStatus;applyContactFilters();
 }else if(view==='AllContacts')applyContactFilters();else load();
}
window.onhashchange=route;
window.onpageshow=e=>{if(e.persisted)location.reload();};
route();
document.addEventListener('click',e=>{
 if(e.target.id!=='access')return;
 const d=$('editor');
 d.innerHTML=`<div class="line"><h2 id="dialogTitle">Supplier access</h2><button id="close">Close</button></div>
 <p>Only an approved supplier with a verified, linked directory contact can activate access. Imported contacts alone cannot sign in.</p>
 <form id="accessForm"><div class="fields"><label class="wide">Business email<input required type="email" name="email"></label>
 <label class="wide">Supplier ID for activation<input name="supplier_id" autocomplete="off"></label></div>
 <button value="invite" class="primary">Generate activation code</button> <button value="disable">Disable access</button></form>
 <p role="status" id="accessNotice"></p><textarea aria-label="One-time activation code" readonly hidden></textarea>`;
 d.showModal();
 $('close').onclick=()=>d.close();
 const form=$('accessForm'),notice=$('accessNotice'),out=d.querySelector('textarea');
 form.onsubmit=async event=>{
  event.preventDefault();
  const action=event.submitter.value;
  if(action==='disable'&&!confirm('Disable this supplier login and terminate its session?'))return;
  const body=Object.fromEntries(new FormData(form));
  out.hidden=true;out.value='';notice.textContent='Checking eligibility…';
  try{
    const r=await fetch('/api/partner/'+action,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
    if(!r.ok)throw Error();
    const result=await r.json();
    if(result.code){
      out.value=result.code;out.hidden=false;
      notice.textContent='Valid for 24 hours at /supplier-login. Verify the recipient independently before sharing. No message sent.';
    }else notice.textContent='Any matching login has been disabled.';
  }catch{notice.textContent='Request declined. Check the supplier ID, approval, linked email and current access.';}
 };
});
document.addEventListener('click',async e=>{
 if(e.target.id!=='inbox')return;
 const d=$('editor');
 d.innerHTML='<div class="line"><h2 id="dialogTitle">Supplier submissions</h2><button id="close">Close</button></div><div id="incoming">Loading…</div>';
 $('close').onclick=()=>d.close();
 const incoming=$('incoming');d.showModal();
 try{
  const r=await fetch('/api/partner/inbox',{cache:'no-store'});
  if(!r.ok)throw Error();
  incoming.innerHTML=(await r.json()).items.map(x=>`<hr><b>${esc(x.company_name)} · ${esc(x.title)}</b><p>${esc(x.author)} · ${esc(x.created)} UTC</p>${x.rfq?
   `RFQ ${esc(x.rfq)} v${esc(x.revision)}<p>${esc(x.currency)} ${esc(x.price)} per unit · Freight ${esc(x.freight)} · Lead time ${esc(x.lead)}</p>${esc(x.terms)}`:
   `<a href="/api/partner/admin-file?id=${encodeURIComponent(x.id)}">Download supplier PDF</a>`}`).join('')||'No submissions yet.';
 }catch{incoming.textContent='Cannot load submissions. Check your administrator session.';}
});


