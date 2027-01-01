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
         WHEN evidence='verified_business_domain' THEN 'Verified' ELSE 'Unverified' END,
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

const fields = ['email','company_name','contact_name','job_title','country','product_category','phone_e164','status','evidence'];
const labels = ['Email','Company','Contact name','Job title','Country','Product category','Phone','Status','Evidence'];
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
  netease:['163.com','126.com','yeah.net','vip.163.com','vip.126.com']
});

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
    if(domain.length>253||! /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(domain)) throw new Error('Enter valid email domains, e.g. mail.com');
    domains.add(domain);
  }
  return [...domains].sort();
}

export function filters(params) {
  const predicates=[], args=[];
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
  const q=(params.get('q')||'').trim().slice(0,150);
  if(q) {
    predicates.push('('+fields.map(f=>`instr(lower(coalesce(${f},'')),lower(?))>0`).join(' OR ')+')');
    args.push(...fields.map(()=>q));
  }
  return {where:predicates.length?' WHERE '+predicates.join(' AND '):'',args};
}

// Quote and neutralize spreadsheet formulas in untrusted CSV fields.
export function csvCell(value) {
  let s=String(value??'');
  if(/^[\s\uFEFF]*[=+\-@]|^[\t\r\n]/u.test(s)) s="'"+s;
  return '"'+s.replaceAll('"','""')+'"';
}
function exportResponse(rows,format) {
  // Do not silently alter malformed legacy email values in a line-based export.
  if(format==='txt' && rows.some(row=>/[\r\n]/.test(row.email))) {
    return reply({error:'A legacy address contains a line break. Correct that record before exporting TXT.'},422);
  }
  const csv=format==='csv', sep=csv?'\r\n':'\n';
  const encoder=new TextEncoder();
  let index=0, first=true;
  const body=new ReadableStream({
    pull(controller) {
      let chunk='';
      if(first) { first=false; if(csv) chunk='\uFEFF'+labels.map(csvCell).join(',')+sep; }
      const end=Math.min(index+256,rows.length);
      while(index<end) {
        const row=rows[index++];
        chunk+=(csv?fields.map(f=>csvCell(row[f])).join(','):row.email)+sep;
      }
      if(chunk) controller.enqueue(encoder.encode(chunk));
      if(index===rows.length) controller.close();
    }
  });
  return new Response(body,{headers:{...headers,
    'Content-Type':csv?'text/csv; charset=utf-8':'text/plain; charset=utf-8',
    'Content-Disposition':`attachment; filename="solvanta-all-contacts.${format}"`
  }});
}

export async function allContacts(request,db,user,stages={}) {
  if(user?.role!=='admin') return reply({error:'Administrator required'},403);
  if(request.method!=='GET') return reply({error:'Unsupported method'},405);
  const p=new URL(request.url).searchParams;
  let filter;
  try { filter=filters(p); } catch(e) { return reply({error:e.message},400); }
  const {where,args}=filter;
  const format=p.get('format')||'';
  if(format&&!['csv','txt'].includes(format)) return reply({error:'Invalid export format'},400);
  const page=Number(p.get('page')||1);
  if(!Number.isSafeInteger(page)||page<1||page>1000000) return reply({error:'Invalid page'},400);
  const selected=directorySql+' SELECT '+fields.join(',')+' FROM directory'+where+' ORDER BY email';
  if(format) {
    const {results}=await db.prepare(selected).bind(...args).all();
    return exportResponse(results,format);
  }
  const query=directorySql+' SELECT '+fields.join(',')+', count(*) OVER() AS total FROM directory'+where+' ORDER BY email LIMIT ? OFFSET ?';
  const {results}=await db.prepare(query).bind(...args,size,(page-1)*size).all();
  const total=results[0]?.total??(page===1?0:(await db.prepare(directorySql+' SELECT count(*) AS total FROM directory'+where).bind(...args).first()).total);
  return reply({rows:results.map(({total,...row})=>row),total,stages,user:user.email});
}
