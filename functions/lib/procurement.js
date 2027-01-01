import { allContacts, directorySummarySql } from './all-contacts.js';
const stages = {
  RFQ:['Draft','Open','Shared RFQ','Closed'],
  Quotation:['Received','Reviewing','Archived'],
  Catalogue:['Current','Archived'],
  Order:['Draft','In review','Shared order','Cancelled'],
  Communication:['Draft','Internal note','Archived']
};
const reply = (data,status=200) => Response.json(data,{status,headers:{'Cache-Control':'private, no-store'}});
const fail = (error,status=400) => reply({error},status);
const str = x => typeof x==='string' ? x.trim() : '';

async function save(request,db,user,url) {
  if(request.headers.get('Origin')!==url.origin) return fail('Origin required',403);
  if(request.headers.get('content-type')?.split(';')[0]!=='application/json') return fail('JSON required',415);
  const raw=await request.text();
  if(raw.length>12000) return fail('Record too large',413);
  let b;
  try { b=JSON.parse(raw); } catch { return fail('Invalid JSON'); }
  if(!b || !Object.hasOwn(stages,b.kind) || typeof b.kind!=='string' || !stages[b.kind].includes(b.state)) return fail('Invalid workflow');
  const {kind,state}=b, supplier=str(b.supplier_id), title=str(b.title);
  if(!supplier || !title || title.length>160) return fail('Supplier and title required');
  if(!await db.prepare('SELECT id FROM suppliers WHERE id=?').bind(supplier).first()) return fail('Unknown supplier');
  const d={};
  for(const key of ['specification','notes','date','quantity','unit','price','currency','freight','terms','moq','lead','link','channel','reference']){
    const value=str(b[key]);
    if(value.length>(key==='notes'?4000:key==='link'?1500:150)) return fail('Field too long');
    if(value) d[key]=value;
  }
  if(d.date && (!/^\d{4}-\d\d-\d\d$/.test(d.date)||!Number.isFinite(Date.parse(d.date))||new Date(d.date).toISOString().slice(0,10)!==d.date)) return fail('Invalid date');
  if(d.link && (!URL.canParse(d.link)||new URL(d.link).protocol!=='https:')) return fail('Use an HTTPS link');
  if(kind==='Catalogue'&&!d.link) return fail('Catalogue URL required');
  if(['Quotation','Order','RFQ'].includes(kind)&&(!/^[1-9]\d{0,6}$/.test(d.quantity)||!d.unit)) return fail('Enter quantity and unit');
  if(['Quotation','Order'].includes(kind)&&(!/^\d{1,7}(\.\d{1,4})?$/.test(d.price)||Number(d.price)<=0||!['USD','GBP','EUR','CNY','CAD'].includes(d.currency)||!/^\d{1,8}(\.\d{1,2})?$/.test(d.freight||'0'))) return fail('Invalid price, currency or freight');
  if(kind==='Communication'&&(!d.notes||!['Email','WhatsApp','Meeting','Phone'].includes(d.channel))) return fail('Channel and message required');
  const id=str(b.id)||crypto.randomUUID();
  let rev=1;
  if(b.id){
    const old=await db.prepare('SELECT revision FROM preview_current WHERE id=? AND supplier_id=? AND kind=?').bind(id,supplier,kind).first();
    if(!old||old.revision!==Number(b.revision)) return fail('Record changed. Refresh and retry.',409);
    rev=old.revision+1;
  }
  const result=await db.prepare(`INSERT INTO preview_procurement
    (id,revision,kind,supplier_id,title,state,details,actor) VALUES (?,?,?,?,?,?,?,?)
    ON CONFLICT(id,revision) DO NOTHING`).bind(id,rev,kind,supplier,title,state,JSON.stringify(d),user.id).run();
  return result.meta.changes===1?reply({id,revision:rev},201):fail('Refresh and retry',409);
}

export async function procurement(request,db,user,contactDb=db){
  const url=new URL(request.url), p=url.searchParams;
  try {
    if(request.method==='POST') return await save(request,db,user,url);
    if(request.method!=='GET') return fail('Unsupported method',405);
    const view=p.get('view')||'Dashboard',page=Number(p.get('page')||1);
    if(!Number.isSafeInteger(page)||page<1||page>1000000) return fail('Invalid page');
    if(view==='AllContacts') return await allContacts(request,contactDb,user,stages);
    if(contactDb!==db&&['Verified','Unverified','Restricted'].includes(view)){
      const contactUrl=new URL(url);contactUrl.searchParams.set('view','AllContacts');contactUrl.searchParams.set('status',view);
      return await allContacts(new Request(contactUrl,request),contactDb,user,stages);
    }
    const q='%'+(p.get('q')||'').slice(0,150)+'%';
    const kind=Object.hasOwn(stages,view);
    const sources={
      Suppliers:'SELECT id,company_name,country,product_category,procurement_status,general_email FROM suppliers',
      Verified:"SELECT company_name,contact_name,job_title,email,phone_e164,do_not_contact,evidence,contact_id FROM preview_directory WHERE verification_status='verified' AND do_not_contact=0",
      Unverified:"SELECT company_name,contact_name,job_title,email,phone_e164,do_not_contact,evidence,contact_id FROM preview_directory WHERE coalesce(verification_status,'')!='verified' AND do_not_contact=0",
      Restricted:"SELECT company_name,contact_name,job_title,email,phone_e164,evidence,contact_id FROM preview_directory WHERE do_not_contact=1",
      Staff:'SELECT email,role,active FROM staff_users',
      Reports:"SELECT kind,state,count(*) AS records,count(distinct supplier_id) AS suppliers FROM preview_current GROUP BY kind,state",
      History:"SELECT m.created_at,m.direction,m.message_type,s.company_name,m.id FROM supplier_messages m JOIN supplier_conversations c ON c.id=m.conversation_id JOIN supplier_contacts h ON h.id=c.contact_id JOIN suppliers s ON s.id=h.supplier_id WHERE h.do_not_contact=0 AND h.verification_status='verified'"
    };
    const activity=['Dashboard','Audit'].includes(view)||kind;
    if(!activity&&!Object.hasOwn(sources,view)) return fail('Unknown view');
    const source=activity?`SELECT p.*,s.company_name,u.email FROM ${view==='Audit'?'preview_procurement':'preview_current'} p JOIN suppliers s ON p.supplier_id=s.id JOIN staff_users u ON u.id=p.actor`:sources[view];
    const search=activity?'company_name||title||kind||state':view==='Staff'?'email':view==='Reports'?'kind||state':view==='Suppliers'?"company_name||ifnull(product_category,'')||ifnull(country,'')":view==='History'?'company_name':"company_name||ifnull(contact_name,'')"+"||ifnull(email,'')||ifnull(phone_e164,'')";
    const order=activity?'seq DESC':view==='Staff'?'email':view==='Reports'?'kind,state':view==='History'?'created_at DESC,id':view==='Suppliers'?'company_name,id':'company_name,contact_id';
    const args=kind?[q,view]:[q];
    const rows=await db.prepare(`SELECT *,count(*) OVER() AS total FROM (${source}) WHERE (${search}) LIKE ? ${kind?'AND kind=?':''} ORDER BY ${order} LIMIT 25 OFFSET ?`).bind(...args,(page-1)*25).all();
    const result={rows:rows.results,total:rows.results[0]?.total||0,stages,user:user.email};
    if(view==='Dashboard'||view==='Reports'){
      const contacts=await contactDb.prepare(directorySummarySql).bind().first();
      const activityStats=await db.prepare(`SELECT (SELECT count(*) FROM suppliers) AS Suppliers,
        count(CASE WHEN kind='RFQ' AND state!='Closed' THEN 1 END) AS RFQ,
        count(CASE WHEN kind='Quotation' AND state!='Archived' THEN 1 END) AS Quotation FROM preview_current`).bind().first();
      result.stats={...contacts,...activityStats};
      try {
        result.dnsVerification=await contactDb.prepare(`SELECT COUNT(*) AS domains,
          coalesce(sum(status NOT IN ('pending','retry')),0) AS completed,
          coalesce(sum(status IN ('mx_present','implicit_mx')),0) AS routable,
          coalesce(sum(status IN ('null_mx','nxdomain','no_mail_route','invalid_domain')),0) AS flagged,
          coalesce(sum(status='unknown'),0) AS inconclusive
          FROM preview_email_domain_checks`).bind().first();
      } catch {/* Optional evidence table may not be available on older preview databases. */}
    }
    return reply(result);
  } catch(error) {
    const msg=String(error?.message||'');
    // Stable, allowlisted categories only; no SQL, contact values, or raw errors.
    const known=[
      [/too many terms in compound select/i,'sql-compound-limit'],
      [/too many sql variables|bind(?:ing)? (?:parameter|variable).*limit/i,'sql-binding-limit'],
      [/expression tree|too many expressions|too many columns/i,'sql-expression-limit'],
      [/too many subrequests|subrequest.*limit|too many queries|query count.*limit/i,'request-count-limit'],
      [/rows? (?:read|scanned)|(?:read|scan).*rows?|row limit/i,'row-read-limit'],
      [/memory|SQLITE_NOMEM|out of memory/i,'memory-limit'],
      [/SQLITE_TOOBIG|string or blob too big|response.*size|result.*size/i,'result-size-limit'],
      [/statement.*(?:length|size)|sql.*(?:length|size)/i,'sql-size-limit'],
      [/timeout|timed out|deadline|SQLITE_INTERRUPT/i,'timeout'],
      [/rate.limit|too many requests/i,'rate-limit'],
      [/cpu|execution time/i,'cpu-limit'],
      [/overload|limit|too many|resource/i,'resource-limit'],
      [/D1|SQL|database/i,'database-query']
    ];
    const reason=known.find(([pattern])=>pattern.test(msg))?.[1]||'unexpected';
    console.warn('Portal request failed',reason);
    return fail('Portal data temporarily unavailable ('+reason+'). Please retry.',503);
  }
}


