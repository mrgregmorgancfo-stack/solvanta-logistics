import {shuffleInPlace} from '../../randomized-export.js';
// Preview administrator-only directory. No writes or changes to contact restrictions.
// SQLite returns the bare columns from the row with the single minimum selection key.
// The key prioritizes restriction, then verification, then source and unique row ID.
export const directorySql = `WITH raw AS (
  SELECT email, company_name, country, product_category, contact_name, job_title, phone_e164,
    CASE WHEN do_not_contact=1 THEN 'Restricted'
         WHEN verification_status='verified' THEN 'Verified' ELSE 'Unverified' END AS status,
    'Directory' AS evidence, 0 AS source_rank, CAST(contact_id AS TEXT) AS stable_id
  FROM supplier_directory
  UNION ALL
  SELECT email, coalesce(nullif(company,''),substr(email,instr(email,'@')+1)), country,
    CASE WHEN json_valid(source) THEN
      CASE WHEN json_type(source,'$.product_match')='text' THEN json_extract(source,'$.product_match') END
    END, contact_name, job_title, phone,
    CASE WHEN restricted=1 THEN 'Restricted'
         WHEN evidence IN ('verified_business_domain','verified_public_business_email') THEN 'Verified' ELSE 'Unverified' END,
    evidence, 1, email
  FROM preview_intake
  UNION ALL
  SELECT general_email, company_name, country, product_category, NULL, NULL, NULL,
    'Unverified', 'General supplier email', 2, CAST(id AS TEXT)
  FROM suppliers
), normalized AS (
  SELECT lower(trim(email)) AS email, company_name, country, product_category, contact_name,
    job_title, phone_e164, status, evidence, source_rank, stable_id
  FROM raw WHERE email IS NOT NULL AND trim(email)<>''
), directory AS (
  SELECT email, company_name, country, product_category, contact_name, job_title, phone_e164, status, evidence,
    min(CASE status WHEN 'Restricted' THEN '0' WHEN 'Verified' THEN '1' ELSE '2' END
      || source_rank || ':' || stable_id) AS selection
  FROM normalized GROUP BY email
)`;

// Lightweight, exact summary of the same normalized email and restriction rules as directorySql.
export const directorySummarySql = `WITH raw AS (
 SELECT lower(trim(email)) AS email,CASE WHEN do_not_contact=1 THEN 0 WHEN verification_status='verified' THEN 1 ELSE 2 END AS status_rank FROM supplier_directory WHERE email IS NOT NULL AND trim(email)<>''
 UNION ALL SELECT lower(trim(email)),CASE WHEN restricted=1 THEN 0 WHEN evidence IN ('verified_business_domain','verified_public_business_email') THEN 1 ELSE 2 END FROM preview_intake WHERE trim(email)<>''
 UNION ALL SELECT lower(trim(general_email)),2 FROM suppliers WHERE general_email IS NOT NULL AND trim(general_email)<>''
), unique_emails AS (SELECT email,min(status_rank) AS status_rank FROM raw GROUP BY email)
SELECT count(*) AS AllContacts,coalesce(sum(status_rank=1),0) AS Verified,coalesce(sum(status_rank=2),0) AS Unverified,coalesce(sum(status_rank=0),0) AS Restricted FROM unique_emails`;

const fields = ['email','provider','company_name','contact_name','job_title','country','product_category','phone_e164','status','evidence'];
const labels = ['Email','Email provider / domain','Company','Contact name','Job title','Country','Product category','Phone','Status','Evidence'];
const headers = {'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'};
const reply = (data,status=200) => Response.json(data,{status,headers});
const size = 25;

// Provider groups use exact mailbox domains so company domains containing a brand name remain visible.
const providerDomains = Object.freeze({
  gmail:['gmail.com','googlemail.com'],
  yahoo:['yahoo.com','ymail.com','rocketmail.com','yahoo.co.uk','yahoo.co.jp','yahoo.co.in','yahoo.in','yahoo.com.au','yahoo.co.nz','yahoo.com.tw','yahoo.com.hk','yahoo.com.sg','yahoo.com.my','yahoo.co.id','yahoo.co.th','yahoo.com.vn','yahoo.com.ph','yahoo.ca','yahoo.de','yahoo.fr','yahoo.es','yahoo.it','yahoo.com.br','yahoo.com.mx','yahoo.com.ar','yahoo.co.kr','yahoo.ie','yahoo.gr','yahoo.dk','yahoo.se','yahoo.no','yahoo.fi','yahoo.co.za','yahoo.ae','yahoo.com.tr','yahoo.pl'],
  hotmail:['hotmail.com','hotmail.co.uk','hotmail.fr','hotmail.de','hotmail.it','hotmail.es','hotmail.ca','hotmail.com.au','hotmail.co.jp','hotmail.com.br','hotmail.com.mx','hotmail.co.nz','hotmail.nl','hotmail.be','hotmail.se','hotmail.dk','hotmail.no','hotmail.gr','hotmail.com.tr','hotmail.co.th','hotmail.com.hk','hotmail.com.tw','hotmail.com.sg','hotmail.co.za','hotmail.ch','hotmail.at'],
  outlook:['outlook.com','outlook.co.uk','outlook.fr','outlook.de','outlook.es','outlook.it','outlook.jp','outlook.com.au','outlook.com.br','outlook.com.tr','live.com','live.co.uk','live.fr','live.de','live.it','live.nl','live.ca','live.com.au','live.co.jp','live.com.mx','live.com.sg','live.com.my','live.com.tw','live.com.hk','live.se','live.dk','live.no','live.be','live.at','live.ie','live.cn','msn.com'],
  icloud:['icloud.com','me.com','mac.com'],
  aol:['aol.com','aim.com','aol.co.uk','aol.de','aol.fr'],
  proton:['proton.me','protonmail.com','protonmail.ch','pm.me'],
  qq:['qq.com','foxmail.com'],
  netease:['163.com','126.com','yeah.net','vip.163.com','vip.126.com','188.com'],
  sina:['sina.com','sina.cn','vip.sina.com','sina.com.cn'],
  sohu:['sohu.com','sogou.com'],
  tom:['tom.com','vip.tom.com','163.net'],
  '21cn':['21cn.com','vip.21cn.com'],
  aliyun:['aliyun.com','aliyun.cn'],
  '139mail':['139.com'],
  '189mail':['189.cn'],
  naver:['naver.com'],
  daum:['daum.net','hanmail.net','kakao.com'],
  nate:['nate.com','empas.com'],
  docomo:['docomo.ne.jp'],
  softbank:['softbank.ne.jp','i.softbank.jp','vodafone.ne.jp'],
  au:['au.com','ezweb.ne.jp'],
  nifty:['nifty.com','nifty.ne.jp'],
  biglobe:['biglobe.ne.jp'],
  ocn:['ocn.ne.jp'],
  hinet:['hinet.net'],
  pchome:['pchome.com.tw'],
  gmx:['gmx.com','gmx.net','gmx.de','gmx.at','gmx.ch'],
  mailcom:['mail.com','email.com','consultant.com','engineer.com','usa.com'],
  webde:['web.de'],
  tuta:['tuta.com','tutanota.com','tutanota.de','tutamail.com','tuta.io','keemail.me'],
  zoho:['zoho.com','zohomail.com','zoho.eu','zohomail.eu','zoho.in'],
  yandex:['yandex.com','yandex.ru','ya.ru','yandex.by','yandex.kz'],
  mailru:['mail.ru','bk.ru','inbox.ru','list.ru','internet.ru'],
  rambler:['rambler.ru','lenta.ru','autorambler.ru','myrambler.ru','ro.ru'],
  fastmail:['fastmail.com','fastmail.fm','fastmail.net'],
  hushmail:['hushmail.com','hush.com'],
  comcast:['comcast.net','xfinity.com'],
  att:['att.net','sbcglobal.net','bellsouth.net','pacbell.net','swbell.net'],
  verizon:['verizon.net'],
  bt:['btinternet.com','btopenworld.com'],
  virgin:['virginmedia.com','ntlworld.com','blueyonder.co.uk'],
  orange:['orange.fr','wanadoo.fr'],
  laposte:['laposte.net'],
  libero:['libero.it','inwind.it','iol.it'],
  mailfence:['mailfence.com'],
  disroot:['disroot.org']
});


// Recognized mailbox services. For custom domains display the actual email domain,
// rather than guessing which company provides the underlying mail hosting.
const providerLabels = Object.freeze({
  gmail:'Gmail',yahoo:'Yahoo',hotmail:'Hotmail',outlook:'Outlook / Live / MSN',
  icloud:'iCloud / Apple Mail',aol:'AOL',proton:'Proton Mail',qq:'QQ / Foxmail',
  netease:'NetEase (163 / 126 Mail)',sina:'Sina Mail',sohu:'Sohu Mail',tom:'TOM Mail',
  '21cn':'21CN Mail',aliyun:'Aliyun Mail','139mail':'139 Mail (China Mobile)',
  '189mail':'189 Mail (China Telecom)',naver:'Naver',daum:'Daum / Hanmail / Kakao',
  nate:'Nate',docomo:'NTT Docomo',softbank:'SoftBank',au:'au / EZweb',nifty:'Nifty',
  biglobe:'BIGLOBE',ocn:'OCN',hinet:'HiNet',pchome:'PChome',gmx:'GMX',mailcom:'Mail.com',
  webde:'WEB.DE',tuta:'Tuta / Tutanota',zoho:'Zoho Mail',yandex:'Yandex Mail',
  mailru:'Mail.ru',rambler:'Rambler Mail',fastmail:'Fastmail',hushmail:'Hushmail',
  comcast:'Comcast / Xfinity',att:'AT&T Mail',verizon:'Verizon Mail',bt:'BT Mail',
  virgin:'Virgin Media',orange:'Orange / Wanadoo',laposte:'La Poste',libero:'Libero Mail',
  mailfence:'Mailfence',disroot:'Disroot'
});
const providerAliases = Object.freeze({
  gmail:['googlemail','google mail'],yahoo:['ymail','rocketmail'],outlook:['outlook','live','msn','microsoft'],
  icloud:['icloud','apple','apple mail'],proton:['protonmail','proton mail'],qq:['qq','foxmail','tencent'],
  netease:['netease','163','126','163 mail','126 mail','wangyi'],
  daum:['daum','hanmail','kakao'],nate:['empas'],au:['ezweb'],tuta:['tutanota'],
  mailru:['vk mail'],comcast:['xfinity'],orange:['wanadoo'],bt:['btinternet']
});
const providerChoices=Object.keys(providerDomains).map(id=>({
  name:providerLabels[id], aliases:[id,...(providerAliases[id]||[])], domains:providerDomains[id]
})).sort((a,b)=>a.name.localeCompare(b.name));
const sqlLiteral=value=>"'"+value.replaceAll("'","''")+"'";
const domainSql="CASE WHEN instr(email,'@')>0 THEN substr(email,instr(email,'@')+1) ELSE '' END";
const providerCase='CASE '+providerChoices.map(p=>'WHEN domain IN ('+p.domains.map(sqlLiteral).join(',')+') THEN '+sqlLiteral(p.name)).join(' ')+" ELSE coalesce(nullif(domain,''),'Unknown domain') END";
export const classifiedSql=directorySql+', email_domains AS (SELECT *, '+domainSql+' AS domain FROM directory), classified AS (SELECT *, '+providerCase+' AS provider FROM email_domains)';
// Address/status/DNS/provider filters do not need the full contact metadata
// during counting. Preserve the exact same normalized deduplication and status
// precedence while keeping the large intermediate result compact.
const lightweightClassifiedSql=directorySummarySql.split('\nSELECT count(*)')[0]
  +", directory AS (SELECT email,CASE status_rank WHEN 0 THEN 'Restricted' WHEN 1 THEN 'Verified' ELSE 'Unverified' END AS status FROM unique_emails)"
  +classifiedSql.slice(classifiedSql.indexOf(', email_domains AS'));
function keysClassifiedSql(){
  const match=column=>`lower(trim(${column})) IN (SELECT value FROM json_each(?1))`;
  return classifiedSql
    .replace('FROM supplier_directory\n  UNION ALL','FROM supplier_directory WHERE '+match('email')+'\n  UNION ALL')
    .replace('FROM preview_intake\n  UNION ALL','FROM preview_intake WHERE '+match('email')+'\n  UNION ALL')
    .replace('FROM suppliers\n), normalized','FROM suppliers WHERE '+match('general_email')+'\n), normalized');
}
const orderBy=Object.freeze({
  'email-asc':'email ASC','email-desc':'email DESC',
  'provider-asc':'provider COLLATE NOCASE ASC, domain COLLATE NOCASE ASC, email ASC',
  'provider-desc':'provider COLLATE NOCASE DESC, domain COLLATE NOCASE DESC, email ASC'
});
const isDomain=domain=>domain.length<=253&&/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(domain);
// DNS evidence is independent of contact verification or consent.
const localSql="substr(email,1,instr(email,'@')-1)";
const syntaxOkSql=`length(email) BETWEEN 5 AND 254 AND length(${localSql}) BETWEEN 1 AND 64 AND length(domain) BETWEEN 3 AND 253
  AND email NOT LIKE '%@%@%' AND ${localSql} NOT LIKE '.%' AND ${localSql} NOT LIKE '%.' AND ${localSql} NOT LIKE '%..%'
  AND ${localSql} NOT GLOB '*[^A-Za-z0-9.!#$%&''*+/=?^_\`{|}~-]*'
  AND domain LIKE '%.%' AND domain NOT GLOB '*[^A-Za-z0-9.-]*' AND domain NOT LIKE '.%'
  AND domain NOT LIKE '%.' AND domain NOT LIKE '%..%' AND domain NOT LIKE '-%' AND domain NOT LIKE '%-'
  AND domain NOT LIKE '%.-%' AND domain NOT LIKE '%-.%'`;
const riskStates="('null_mx','nxdomain','no_mail_route','invalid_domain')";
const dnsLabels={pending:'Pending DNS check',retry:'Temporary DNS issue — retry pending',mx_present:'MX record present',implicit_mx:'Address fallback only',null_mx:'No mail accepted (null MX)',nxdomain:'Domain does not exist',no_mail_route:'No mail-routing record',invalid_domain:'Invalid domain format',unknown:'DNS inconclusive'};
export const formatNeedsReview=email=>{
  const parts=email.split('@');if(parts.length!==2||email.length<5||email.length>254)return true;
  const [local,domain]=parts;
  return !local||local.length>64||!domain||domain.length<3||domain.length>253||local.startsWith('.')||local.endsWith('.')||local.includes('..')||
    !/^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+$/.test(local)||!domain.includes('.')||!/^[a-z0-9.-]+$/i.test(domain)||
    domain.startsWith('.')||domain.endsWith('.')||domain.includes('..')||domain.startsWith('-')||domain.endsWith('-')||domain.includes('.-')||domain.includes('-.');
};
async function annotateDns(db,rows){
  const domains=[...new Set(rows.map(row=>row.email.split('@').slice(1).join('@')).filter(Boolean))];
  let byDomain=new Map();
  if(domains.length){
    try{
      const {results}=await db.prepare("SELECT domain,status,checked_at FROM preview_email_domain_checks WHERE domain IN (SELECT value FROM json_each(?))").bind(JSON.stringify(domains)).all();
      byDomain=new Map(results.map(x=>[x.domain,x]));
    }catch{/* Missing optional evidence is not a positive verification. */}
  }
  return rows.map(({total,...row})=>{
    const check=byDomain.get(row.email.split('@').slice(1).join('@'));
    return {...row,format_review:formatNeedsReview(row.email)?'Review required':'Syntax passed',dns_status:dnsLabels[check?.status]||'Not checked'};
  });
}
function providerFilter(value,predicates,args) {
  const term=value.trim().toLowerCase().replace(/^@/,'');
  if(!term)return;
  if(term.length>253)throw new Error('Email provider search is too long');
  // Exact brand/alias selections include all recognized domains of that brand.
  const brand=providerChoices.find(p=>p.name.toLowerCase()===term||p.aliases.some(a=>a.toLowerCase()===term));
  if(brand){predicates.push('domain IN (SELECT value FROM json_each(?))');args.push(JSON.stringify(brand.domains));}
  else if(isDomain(term)){predicates.push('domain=?');args.push(term);}
  else {predicates.push('(instr(lower(provider),?)>0 OR instr(domain,?)>0)');args.push(term,term);}
}

export function excludedDomains(params) {
  const providers=(params.get('excludeProviders')||'').split(',').map(v=>v.trim().toLowerCase()).filter(Boolean);
  const raw=params.get('excludeDomains')||'';
  if(providers.length>Object.keys(providerDomains).length||raw.length>1500) throw new Error('Too many email exclusions');
  const domains=new Set();
  for(const provider of providers) {
    if(!Object.hasOwn(providerDomains,provider)) throw new Error('Invalid email provider');
    for(const domain of providerDomains[provider]) domains.add(domain);
  }
  const custom=raw.toLowerCase().split(/[\s,;]+/).filter(Boolean).map(v=>v.replace(/^@/,''));
  if(custom.length>30) throw new Error('Enter up to 30 additional email domains');
  for(const domain of custom) {
    if(!isDomain(domain)) throw new Error('Enter valid email domains, e.g. mail.com');
    domains.add(domain);
  }
  return [...domains].sort();
}

// Bulk selections are represented by compact tokens, not thousands of domains in a URL.
// All matching terms use the same provider-name, alias and domain matching as the picker.
const knownMailboxDomains=[...new Set(providerChoices.flatMap(p=>p.domains))].sort();
const providerMatches=(p,term)=>[p.name,...p.aliases,...p.domains].some(x=>x.toLowerCase().includes(term));
function includeProviderSelection(params,predicates,args) {
  const raw=params.get('includeProviders')||'';
  if(!raw)return;
  if(raw.length>6000)throw new Error('Too many selected providers or domains');
  let selection;
  try{selection=JSON.parse(raw);}catch{throw new Error('Invalid provider selection');}
  if(!Array.isArray(selection)||selection.length>100||selection.some(v=>typeof v!=='string')) throw new Error('Select up to 100 individual or bulk provider options');
  const included=new Set(),matches=new Set();
  let allKnown=false,others=false;
  for(const choice of selection){
    const key=choice.trim().toLowerCase();
    if(key==='known:all')allKnown=true;
    else if(key==='others')others=true;
    else if(key.startsWith('brand:')){
      const id=key.slice(6);
      if(!Object.hasOwn(providerDomains,id))throw new Error('Invalid selected email provider');
      for(const domain of providerDomains[id])included.add(domain);
    }else if(key.startsWith('domain:')){
      const domain=key.slice(7);
      if(!isDomain(domain))throw new Error('Invalid selected email domain');
      included.add(domain);
    }else if(key.startsWith('match:')){
      const term=key.slice(6).trim().replace(/^@/,'');
      if(!term||term.length>253)throw new Error('Enter a provider or domain search before selecting all matches');
      matches.add(term);
      for(const p of providerChoices)if(providerMatches(p,term))for(const domain of p.domains)included.add(domain);
    }else throw new Error('Invalid provider selection');
  }
  // The two complementary sets together include the entire directory; other filters still apply.
  if(allKnown&&others)return;
  if(allKnown)for(const domain of knownMailboxDomains)included.add(domain);
  const clauses=[];
  if(included.size){
    clauses.push('domain IN (SELECT value FROM json_each(?))');
    args.push(JSON.stringify([...included].sort()));
  }
  if(matches.size){
    clauses.push('EXISTS (SELECT 1 FROM json_each(?) AS terms WHERE instr(classified.domain,terms.value)>0)');
    args.push(JSON.stringify([...matches].sort()));
  }
  if(others){
    clauses.push('domain NOT IN (SELECT value FROM json_each(?))');
    args.push(JSON.stringify(knownMailboxDomains));
  }
  if(clauses.length)predicates.push('('+clauses.join(' OR ')+')');
}

// Match literal email beginnings and whole domain-label suffixes; OR within
// each comma-separated field, AND between fields. Avoid wildcard semantics.
function affixTerms(params,key){
  const raw=params.get(key)||'';
  if(raw.length>1500)throw new Error('Email prefix or domain suffix filter is too long');
  const terms=[...new Set(raw.toLowerCase().split(/[\s,;]+/).filter(Boolean))];
  if(terms.length>30)throw new Error('Enter at most 30 prefixes or suffixes');
  if(['emailPrefix','excludeEmailPrefix'].includes(key)){
    if(terms.some(term=>term.length>65||!/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@?$/.test(term)))throw new Error('Enter email prefixes such as sales@ or info@');
    return terms;
  }
  const suffixes=terms.map(term=>term.replace(/^\./,''));
  if(suffixes.some(term=>term.length>253||!term.split('.').every(label=>/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))))throw new Error('Enter domain suffixes such as .cn, .de or .co.uk');
  return [...new Set(suffixes)];
}
function affixConditions(params,embedded=false){
  const conditions=[],args=[];
  const values=terms=>{const json=JSON.stringify(terms);if(embedded)return sqlLiteral(json);args.push(json);return '?';};
  for(const [prefixKey,suffixKey,negate] of [['emailPrefix','domainSuffix',''],['excludeEmailPrefix','excludeDomainSuffix','NOT ']]){
    const prefix=affixTerms(params,prefixKey),suffix=affixTerms(params,suffixKey);
    if(prefix.length)conditions.push(`${negate}EXISTS (SELECT 1 FROM json_each(${values(prefix)}) AS prefixes WHERE substr(email,1,length(prefixes.value))=prefixes.value COLLATE NOCASE)`);
    if(suffix.length)conditions.push(`${negate}EXISTS (SELECT 1 FROM json_each(${values(suffix)}) AS suffixes WHERE domain=suffixes.value COLLATE NOCASE OR substr(domain,-length(suffixes.value)-1)='.'||suffixes.value COLLATE NOCASE)`);
  }
  return {conditions,args};
}

// Literal keyword matching across the two email parts. In both mode the same
// keyword must occur in both places, rather than different keywords matching each.
function emailKeywordConditions(params,embedded=false,emailExpr="email",domainExpr="domain"){
  const localExpr=emailExpr==="email"?localSql:`substr(${emailExpr},1,instr(${emailExpr},'@')-1)`;
  const conditions=[],args=[];
  for(const [key,modeKey,defaultMode,negate] of [['emailKeyword','keywordMode','both',''],['excludeEmailKeyword','excludeKeywordMode','either','NOT ']]){
  const raw=params.get(key)||'',mode=params.get(modeKey)||defaultMode;
  if(!['both','either','local','domain'].includes(mode))throw new Error('Invalid email keyword match mode');
  if(raw.length>500)throw new Error('Email keyword filter is too long');
  const terms=[...new Set(raw.toLowerCase().split(',').map(term=>term.trim()).filter(Boolean))];
  if(terms.length>10||terms.some(term=>term.length>80||term.includes('@')||/[\x00-\x1f\x7f]/.test(term)))throw new Error('Enter up to 10 email keywords without @, separated by commas');
  if(!terms.length)continue;
  // Literal scalar comparisons avoid a correlated json_each scan per email.
  const value=term=>{if(embedded)return sqlLiteral(term);args.push(term);return '?';};
  const matches=terms.map(term=>{
    const local=()=>`instr(${localExpr},${value(term)})>0`;
    const domain=()=>`instr(${domainExpr},${value(term)})>0`;
    return mode==='both'?`(${local()} AND ${domain()})`:mode==='either'?`(${local()} OR ${domain()})`:mode==='local'?local():domain();
  });
  conditions.push(`${negate}(instr(${emailExpr},'@')>0 AND (${matches.join(' OR ')}))`);
  }
  return {conditions,args};
}

// Narrow selective filters before grouping full contact metadata. All sources still
// participate for each selected address, so restriction precedence is unchanged.
export function scopedClassifiedSql(params,range=null){
  const isApify=params.get('source')==='apify', verification=params.get('verificationCheck')||'';
  const selective=['risk','format_review','route','unknown'].includes(verification);
  const affixes=affixConditions(params,true).conditions,keywords=emailKeywordConditions(params,true).conditions;
  if(!isApify&&!selective&&!affixes.length&&!keywords.length)return classifiedSql;
  // Email-only conditions depend solely on the normalized address, so they
  // can be evaluated directly in every source before deduplicating. Avoid a
  // second scan/materialized target set for keyword searches on millions of rows.
  if(!isApify&&positiveAddressFilter(params)){
    const predicate=column=>{
      const normalized=`lower(trim(${column}))`;
      const domain=`CASE WHEN instr(${normalized},'@')>0 THEN substr(${normalized},instr(${normalized},'@')+1) ELSE '' END`;
      const terms=[...new Set((params.get('emailKeyword')||'').toLowerCase().split(',').map(x=>x.trim()).filter(Boolean))];
      // A fast whole-address prefilter is necessary for every inclusion mode.
      // Exact per-part conditions still determine the final result.
      const pre=terms.map(term=>`instr(${normalized},${sqlLiteral(term)})>0`).join(' OR ');
      const limits=range?[range[0]===null?'':normalized+'>='+sqlLiteral(range[0]),range[1]===null?'':normalized+'<'+sqlLiteral(range[1])]:[];
      const prefixes=affixTerms(params,'emailPrefix').map(term=>`(${normalized}>=${sqlLiteral(term)} AND ${normalized}<${sqlLiteral(prefixUpper(term))})`);
      const suffixes=affixTerms(params,'domainSuffix').map(term=>`(${domain}=${sqlLiteral(term)} OR substr(${domain},-${term.length+1})=${sqlLiteral('.'+term)})`);
      return [...limits,prefixes.length?'('+prefixes.join(' OR ')+')':'',suffixes.length?'('+suffixes.join(' OR ')+')':'',pre?'('+pre+')':'',...emailKeywordConditions(params,true,normalized,domain).conditions].filter(Boolean).join(' AND ');
    };
    return classifiedSql
      .replace('FROM supplier_directory\n  UNION ALL','FROM supplier_directory WHERE '+predicate('email')+'\n  UNION ALL')
      .replace('FROM preview_intake\n  UNION ALL','FROM preview_intake WHERE lower(trim(email)) IN (SELECT lower(trim(email)) FROM preview_intake WHERE '+predicate('email')+')\n  UNION ALL')
      .replace('FROM suppliers\n), normalized','FROM suppliers WHERE '+predicate('general_email')+'\n), normalized');
  }

  const intake="SELECT lower(trim(email)) AS email FROM preview_intake WHERE trim(email)<>''"+(isApify?" AND lower(source) LIKE '%apify%'":"")+(range?" AND "+rangePredicate('email',range):"");
  const candidates=isApify?intake:intake+" UNION ALL SELECT lower(trim(email)) FROM supplier_directory WHERE email IS NOT NULL AND trim(email)<>'' UNION ALL SELECT lower(trim(general_email)) FROM suppliers WHERE general_email IS NOT NULL AND trim(general_email)<>''";
  const condition={
    risk:`(NOT (${syntaxOkSql}) OR domain IN (SELECT domain FROM preview_email_domain_checks WHERE status IN ${riskStates}))`,
    format_review:`NOT (${syntaxOkSql})`,
    route:"domain IN (SELECT domain FROM preview_email_domain_checks WHERE status IN ('mx_present','implicit_mx'))",
    unknown:"domain IN (SELECT domain FROM preview_email_domain_checks WHERE status='unknown')"
  }[verification];
  const scope=[condition,...affixes,...keywords].filter(Boolean).join(' AND ');
  return classifiedSql.replace('WITH raw AS (',`WITH candidate_addresses AS (${candidates}), candidate_domains AS (SELECT email,${domainSql} AS domain FROM candidate_addresses), target_emails AS (SELECT DISTINCT email FROM candidate_domains${scope?' WHERE '+scope:''}), raw AS (`)
    .replace('FROM supplier_directory\n  UNION ALL','FROM supplier_directory WHERE lower(trim(email)) IN (SELECT email FROM target_emails)\n  UNION ALL')
    .replace('FROM preview_intake\n  UNION ALL','FROM preview_intake WHERE lower(trim(email)) IN (SELECT email FROM target_emails)\n  UNION ALL')
    .replace('FROM suppliers\n), normalized','FROM suppliers WHERE lower(trim(general_email)) IN (SELECT email FROM target_emails)\n), normalized');
}

export function filters(params) {
  const predicates=[], args=[];
  const affixes=affixConditions(params);predicates.push(...affixes.conditions);args.push(...affixes.args);
  const keywords=emailKeywordConditions(params);predicates.push(...keywords.conditions);args.push(...keywords.args);
  const source=params.get('source')||'';
  if(source){
    if(source!=='apify')throw new Error('Invalid contact source');
    // Match recorded Apify provenance even when a higher-priority directory row wins deduplication.
    predicates.push("EXISTS (SELECT 1 FROM preview_intake AS i WHERE lower(trim(i.email))=classified.email AND lower(i.source) LIKE '%apify%')");
  }
  const verificationCheck=params.get('verificationCheck')||'';
  if(verificationCheck){
    const checks={
      risk:`(NOT (${syntaxOkSql}) OR domain IN (SELECT domain FROM preview_email_domain_checks WHERE status IN ${riskStates}))`,
      format_review:`NOT (${syntaxOkSql})`,
      route:"domain IN (SELECT domain FROM preview_email_domain_checks WHERE status IN ('mx_present','implicit_mx'))",
      pending:"domain NOT IN (SELECT domain FROM preview_email_domain_checks WHERE status NOT IN ('pending','retry'))",
      unknown:"domain IN (SELECT domain FROM preview_email_domain_checks WHERE status='unknown')"
    };
    if(!Object.hasOwn(checks,verificationCheck))throw new Error('Invalid verification check');
    predicates.push(checks[verificationCheck]);
  }
  const status=params.get('status')||'';
  if(status) {
    if(!['Verified','Unverified','Restricted'].includes(status)) throw new Error('Invalid contact status');
    predicates.push('status=?'); args.push(status);
  }
  for(const [key,field] of [['country','country'],['category','product_category'],['company','company_name'],['title','job_title']]) {
    const value=(params.get(key)||'').trim().slice(0,150);
    if(value) { predicates.push(`instr(lower(coalesce(${field},'')),lower(?))>0`); args.push(value); }
  }
  const exclusions=excludedDomains(params);
  if(exclusions.length) {
    predicates.push("(CASE WHEN instr(email,'@')>0 THEN substr(email,instr(email,'@')+1) ELSE '' END) NOT IN (SELECT value FROM json_each(?))");
    args.push(JSON.stringify(exclusions));
  }
  includeProviderSelection(params,predicates,args);
  providerFilter(params.get('provider')||'',predicates,args);
  const q=(params.get('q')||'').trim().slice(0,150);
  if(q) {
    predicates.push('('+fields.map(f=>`instr(lower(coalesce(${f},'')),lower(?))>0`).join(' OR ')+')');
    args.push(...fields.map(()=>q));
  }
  return {where:predicates.length?' WHERE '+predicates.join(' AND '):'',args,requiresMetadata:['q','country','category','company','title'].some(key=>(params.get(key)||'').trim())};
}

// Quote and neutralize spreadsheet formulas in untrusted CSV fields.
export function csvCell(value) {
  let s=String(value??'');
  if(/^[\s\uFEFF]*[=+\-@]|^[\t\r\n]/u.test(s)) s="'"+s;
  return '"'+s.replaceAll('"','""')+'"';
}
const exportHeader=format=>format==='csv'?'\uFEFF'+labels.map(csvCell).join(',')+'\r\n':'';
const exportRecord=(row,format)=>format==='csv'?fields.map(f=>csvCell(row[f])).join(',')+'\r\n':row.email+'\n';
function exportResponse(rows,format,{includeHeader=true,extraHeaders={},recordBatch=false}={}) {
  // Do not silently alter malformed legacy email values in a line-based export.
  if(format==='txt' && rows.some(row=>/[\r\n]/.test(row.email))) {
    return reply({error:'A legacy address contains a line break. Correct that record before exporting TXT.'},422);
  }
  if(recordBatch)return Response.json({header:includeHeader?exportHeader(format):'',records:rows.map(row=>exportRecord(row,format))},{headers:{...headers,...extraHeaders}});
  const csv=format==='csv';
  const encoder=new TextEncoder();
  let index=0, first=true;
  const body=new ReadableStream({
    pull(controller) {
      let chunk='';
      if(first) { first=false; if(includeHeader) chunk=exportHeader(format); }
      const end=Math.min(index+256,rows.length);
      while(index<end) {
        const row=rows[index++];
        chunk+=exportRecord(row,format);
      }
      if(chunk) controller.enqueue(encoder.encode(chunk));
      if(index===rows.length) controller.close();
    }
  });
  return new Response(body,{headers:{...headers,...extraHeaders,
    'Content-Type':csv?'text/csv; charset=utf-8':'text/plain; charset=utf-8',
    'Content-Disposition':`attachment; filename="solvanta-all-contacts.${format}"`
  }});
}

// Key ranges are disjoint in SQLite's normalized-email ordering. Restrict each
// source BEFORE grouping so no batch repeatedly materializes the entire directory.
export const exportBatchSize=10000;
export function exportRangeSql(cursor,upper,lightweight=false){
  const range=column=>`lower(trim(${column}))>${sqlLiteral(cursor)}`+(upper===null?'':` AND lower(trim(${column}))<=${sqlLiteral(upper)}`);
  if(lightweight)return lightweightClassifiedSql
    .replace('FROM supplier_directory WHERE ',()=> 'FROM supplier_directory WHERE '+range('email')+' AND ')
    .replace('FROM preview_intake WHERE ',()=> 'FROM preview_intake WHERE '+range('email')+' AND ')
    .replace('FROM suppliers WHERE ',()=> 'FROM suppliers WHERE '+range('general_email')+' AND ');
  return classifiedSql
    .replace('FROM supplier_directory\n  UNION ALL',()=> 'FROM supplier_directory WHERE '+range('email')+'\n  UNION ALL')
    .replace('FROM preview_intake\n  UNION ALL',()=> 'FROM preview_intake WHERE '+range('email')+'\n  UNION ALL')
    .replace('FROM suppliers\n), normalized',()=> 'FROM suppliers WHERE '+range('general_email')+'\n), normalized');
}
export async function exportBatch(db,filter,format,cursor,recordBatch=false,batchSize=exportBatchSize){
  // The preview expression index makes this a bounded seek rather than a full scan.
  const bound=await db.prepare("SELECT max(email) AS upper FROM (SELECT lower(trim(email)) AS email FROM preview_intake WHERE lower(trim(email))>? ORDER BY lower(trim(email)) LIMIT ?)").bind(cursor,batchSize).first();
  const upper=bound.upper??null;
  if(upper!==null&&upper===cursor)throw new Error('Export cursor did not advance');
  const lightweight=format==='txt'&&!filter.requiresMetadata;
  const {results}=await db.prepare(exportRangeSql(cursor,upper,lightweight)+' SELECT '+(format==='txt'?'email':fields.join(','))+' FROM classified'+filter.where+' ORDER BY email ASC').bind(...filter.args).all();
  return exportResponse(results,format,{recordBatch,includeHeader:cursor==='',extraHeaders:{
    'X-Export-Count':String(results.length),'X-Export-Complete':upper===null?'1':'0',
    'X-Export-Cursor':upper===null?'':encodeURIComponent(upper)
  }});
}

// Disjoint normalized-address ranges bound each query independently. Every
// source uses the same boundaries, so cross-source deduplication is unchanged.
const searchBoundaries=[null,'b','c','d','g','k','o','s','u',null];
const searchRanges=searchBoundaries.slice(0,-1).map((v,i)=>[v,searchBoundaries[i+1]]);
const prefixUpper=term=>term.slice(0,-1)+String.fromCharCode(term.charCodeAt(term.length-1)+1);
const positiveAddressFilter=p=>Boolean((p.get('emailKeyword')||'').split(',').some(term=>term.trim())||affixTerms(p,'emailPrefix').length||affixTerms(p,'domainSuffix').length);
function relevantRanges(p){
 const prefixes=affixTerms(p,'emailPrefix');
 return prefixes.length?searchRanges.filter(([lo,hi])=>prefixes.some(term=>(hi===null||term<hi)&&(lo===null||prefixUpper(term)>lo))):searchRanges;
}
function rangePredicate(column,range){
 const key=`lower(trim(${column}))`;
 return [range[0]===null?'':key+'>='+sqlLiteral(range[0]),range[1]===null?'':key+'<'+sqlLiteral(range[1])].filter(Boolean).join(' AND ')||'1';
}
function boundedSql(p,range,filter){
 if(positiveAddressFilter(p)||p.get('source')==='apify')return scopedClassifiedSql(p,range);
 const rangeFor=column=>rangePredicate(column,range);
 if(!filter.requiresMetadata)return lightweightClassifiedSql
  .replace('FROM supplier_directory WHERE ',()=> 'FROM supplier_directory WHERE '+rangeFor('email')+' AND ')
  .replace('FROM preview_intake WHERE ',()=> 'FROM preview_intake WHERE '+rangeFor('email')+' AND ')
  .replace('FROM suppliers WHERE ',()=> 'FROM suppliers WHERE '+rangeFor('general_email')+' AND ');
 return classifiedSql
  .replace('FROM supplier_directory\n  UNION ALL',()=> 'FROM supplier_directory WHERE '+rangeFor('email')+'\n  UNION ALL')
  .replace('FROM preview_intake\n  UNION ALL',()=> 'FROM preview_intake WHERE '+rangeFor('email')+'\n  UNION ALL')
  .replace('FROM suppliers\n), normalized',()=> 'FROM suppliers WHERE '+rangeFor('general_email')+'\n), normalized');
}
const asciiFold=s=>String(s).replace(/[A-Z]/g,c=>c.toLowerCase());
const byteCompare=(a,b)=>{const x=Array.from(String(a),c=>c.codePointAt(0)),y=Array.from(String(b),c=>c.codePointAt(0));for(let i=0;i<Math.min(x.length,y.length);i++)if(x[i]!==y[i])return x[i]-y[i];return x.length-y.length;};
const providerSort=(a,b,sort)=>{
 const direction=sort==='provider-desc'?-1:1;
 return direction*(byteCompare(asciiFold(a.provider),asciiFold(b.provider))||byteCompare(asciiFold(a.domain),asciiFold(b.domain)))||byteCompare(a.email,b.email);
};
async function rangeMap(items,fn){
 const out=[];
 for(let i=0;i<items.length;i+=3)out.push(...await Promise.all(items.slice(i,i+3).map(fn)));
 return out;
}
async function boundedContactPage(db,p,filter,sort,page,stages,user){
 const matchingRanges=relevantRanges(p);
 const ranges=sort==='email-desc'?[...matchingRanges].reverse():matchingRanges;
 const totals=await rangeMap(ranges,async range=>{
  const sql=boundedSql(p,range,filter);
  const count=await db.prepare(sql+' SELECT count(*) AS total FROM classified'+filter.where).bind(...filter.args).first();
  return {sql,total:Number(count.total)};
 });
 const total=totals.reduce((n,x)=>n+x.total,0);
 let skip=(page-1)*size,keys=[];
 if(skip<total){
  if(sort.startsWith('provider-')){
   const groups=await rangeMap(totals.filter(part=>part.total),async part=>(await db.prepare(part.sql+' SELECT email,provider,domain FROM classified'+filter.where+' ORDER BY '+orderBy[sort]+' LIMIT ?').bind(...filter.args,Math.min(part.total,page*size)).all()).results);
   keys=groups.flat().sort((a,b)=>providerSort(a,b,sort)).slice(skip,skip+size).map(r=>r.email);
  }else for(const part of totals){
   if(skip>=part.total){skip-=part.total;continue;}
   const {results}=await db.prepare(part.sql+' SELECT email FROM classified'+filter.where+' ORDER BY '+orderBy[sort]+' LIMIT ? OFFSET ?').bind(...filter.args,size-keys.length,skip).all();
   keys.push(...results.map(r=>r.email));skip=0;if(keys.length>=size)break;
  }
 }
 const {results}=keys.length?await db.prepare(keysClassifiedSql()+' SELECT '+fields.join(',')+' FROM classified').bind(JSON.stringify(keys)).all():{results:[]};
 const byEmail=new Map(results.map(row=>[row.email,row]));
 if(byEmail.size!==keys.length)throw new Error('Contact directory changed; apply filters again');
 return reply({rows:await annotateDns(db,keys.map(email=>byEmail.get(email))),total,stages,user:user.email,providers:providerChoices});
}
export async function allContacts(request,db,user,stages={}) {
  if(user?.role!=='admin') return reply({error:'Administrator required'},403);
  if(request.method!=='GET') return reply({error:'Unsupported method'},405);
  const p=new URL(request.url).searchParams;
  const format=p.get('format')||'';
  if(format==='providers') {
    // Facet counts use the same deduplicated directory and applied non-provider
    // filters as exports. Ignore inclusion selections to keep other providers discoverable.
    const facetParams=new URLSearchParams(p);
    facetParams.delete('includeProviders');facetParams.delete('provider');
    let facet;
    try{facet=filters(facetParams);}catch(e){return reply({error:e.message},400);}
    let results;
    if(facet.where){
      const groups=await rangeMap(relevantRanges(facetParams),async range=>(await db.prepare(boundedSql(facetParams,range,facet)+' SELECT domain,count(*) AS contacts FROM classified'+facet.where+' GROUP BY domain').bind(...facet.args).all()).results);
      const sums=new Map();
      for(const rows of groups)for(const row of rows)sums.set(row.domain,(sums.get(row.domain)||0)+Number(row.contacts));
      results=[...sums].map(([domain,contacts])=>({domain,contacts})).sort((a,b)=>b.contacts-a.contacts||a.domain.localeCompare(b.domain));
    }else results=(await db.prepare(scopedClassifiedSql(facetParams)+' SELECT domain,count(*) AS contacts FROM classified'+facet.where+' GROUP BY domain ORDER BY contacts DESC, domain').bind(...facet.args).all()).results;
    const domains=results.map(r=>({domain:r.domain,contacts:r.contacts,selectable:isDomain(r.domain)}));
    const counts=new Map(domains.map(d=>[d.domain,d.contacts]));
    const known=knownMailboxDomains.reduce((n,d)=>n+(counts.get(d)||0),0);
    const total=domains.reduce((n,d)=>n+d.contacts,0);
    return reply({
      providers:providerChoices.map(provider=>({...provider,contacts:provider.domains.reduce((n,d)=>n+(counts.get(d)||0),0)})),
      domains,stats:{total,known,others:total-known}
    });
  }
  let filter;
  try { filter=filters(p); } catch(e) { return reply({error:e.message},400); }
  const {where,args}=filter;
  const scopedSql=scopedClassifiedSql(p);
  if(format&&!['csv','txt'].includes(format)) return reply({error:'Invalid export format'},400);
  const page=Number(p.get('page')||1);
  if(!Number.isSafeInteger(page)||page<1||page>1000000) return reply({error:'Invalid page'},400);
  const sort=p.get('sort')||'email-asc';
  if(!Object.hasOwn(orderBy,sort))return reply({error:'Invalid sort order'},400);
  const order=' ORDER BY '+orderBy[sort];
  const selected=scopedSql+' SELECT '+fields.join(',')+' FROM classified'+where;
  if(format) {
    if(p.get('batch')==='1'){
      const cursor=p.get('cursor')||'';
      if(cursor.length>2048||/[\x00-\x1f\x7f]/.test(cursor))return reply({error:'Invalid export cursor'},400);
      const batchSize=Number(p.get('batchSize')||exportBatchSize);
      if(!Number.isSafeInteger(batchSize)||batchSize<1000||batchSize>exportBatchSize)return reply({error:'Invalid export batch size'},400);
      return exportBatch(db,filter,format,cursor,p.get('records')==='1',batchSize);
    }
    // Randomize small downloads independently of the table sort. Large downloads
    // use whole-file local bucket shuffling without a giant database query.
    let results=[];
    if(where){
      const exportFilter={...filter,requiresMetadata:format==='csv'||filter.requiresMetadata};
      for(const range of relevantRanges(p)){
        const sql=boundedSql(p,range,exportFilter);
        const {results:part}=await db.prepare(sql+' SELECT '+(format==='txt'?'email':fields.join(','))+' FROM classified'+where+' LIMIT ?').bind(...args,exportBatchSize+1-results.length).all();
        results.push(...part);
        if(results.length>exportBatchSize)break;
      }
    }else results=(await db.prepare(selected+' LIMIT ?').bind(...args,exportBatchSize+1).all()).results;
    if(results.length>exportBatchSize)return reply({error:'Large exports must be downloaded in batches from the administrator portal.'},413);
    if(p.has('expectedTotal')&&Number(p.get('expectedTotal'))!==results.length)return reply({error:'Directory count changed. Apply filters and retry.'},409);
    return exportResponse(shuffleInPlace(results),format);
  }
  if((where||sort!=='email-asc')&&(!sort.startsWith('provider-')||page*size<=25000))return boundedContactPage(db,p,filter,sort,page,stages,user);
  // The default directory contains millions of rows. Compute the exact total
  // from the lightweight status summary, and only resolve metadata for a
  // bounded prefix of the indexed intake plus the other source rows.
  if(!where&&sort==='email-asc'){
    const summary=await db.prepare(directorySummarySql).bind().first();
    const total=summary.AllContacts;
    if((page-1)*size>=total)return reply({rows:[],total,stages,user:user.email,providers:providerChoices});
    const limit=page*size;
    const bound=await db.prepare("SELECT count(*) AS n,max(email) AS upper FROM (SELECT DISTINCT lower(trim(email)) AS email FROM preview_intake WHERE lower(trim(email))>'' ORDER BY lower(trim(email)) LIMIT ?)").bind(limit).first();
    const upper=bound.n===limit?bound.upper:null;
    const {results}=await db.prepare(exportRangeSql('',upper)+' SELECT '+fields.join(',')+' FROM classified ORDER BY email ASC LIMIT ? OFFSET ?').bind(size,(page-1)*size).all();
    return reply({rows:await annotateDns(db,results.map(row=>({...row,total}))),total,stages,user:user.email,providers:providerChoices});
  }
  if(!['emailKeyword','q','country','category','company','title'].some(key=>(p.get(key)||'').trim())&&p.get('source')!=='apify'){
    const count=await db.prepare(lightweightClassifiedSql+' SELECT count(*) AS total FROM classified'+where).bind(...args).first();
    const total=count.total;
    if((page-1)*size>=total)return reply({rows:[],total,stages,user:user.email,providers:providerChoices});
    const {results:keys}=await db.prepare(lightweightClassifiedSql+' SELECT email FROM classified'+where+order+' LIMIT ? OFFSET ?').bind(...args,size,(page-1)*size).all();
    const {results}=await db.prepare(keysClassifiedSql()+' SELECT '+fields.join(',')+' FROM classified'+order).bind(JSON.stringify(keys.map(row=>row.email))).all();
    return reply({rows:await annotateDns(db,results.map(row=>({...row,total}))),total,stages,user:user.email,providers:providerChoices});
  }
  const query=scopedSql+' SELECT '+fields.join(',')+', count(*) OVER() AS total FROM classified'+where+order+' LIMIT ? OFFSET ?';
  const {results}=await db.prepare(query).bind(...args,size,(page-1)*size).all();
  const total=results[0]?.total??(page===1?0:(await db.prepare(scopedSql+' SELECT count(*) AS total FROM classified'+where).bind(...args).first()).total);
  return reply({rows:await annotateDns(db,results),total,stages,user:user.email,providers:providerChoices});
}


