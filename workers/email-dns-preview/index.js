const MAX_BATCH=120, CONCURRENCY=4, PAUSE_MS=1200, MAX_ATTEMPTS=3;
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
export const validDomain=domain=>typeof domain==='string'&&domain.length<=253&&domain.includes('.')&&domain.split('.').every(label=>/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label));

async function lookup(domain,type,fetcher){
  const url=new URL('https://cloudflare-dns.com/dns-query');
  url.searchParams.set('name',domain);url.searchParams.set('type',type);
  try{
    const r=await fetcher(url,{headers:{Accept:'application/dns-json'},redirect:'error',signal:AbortSignal.timeout(8000)});
    if(r.status===429)return {rateLimited:true};
    if(!r.ok)return {temporary:true};
    const d=await r.json();
    if(typeof d.Status!=='number'||![0,3].includes(d.Status)||d.TC===true)return {temporary:true};
    return {code:d.Status,answers:Array.isArray(d.Answer)?d.Answer:[]};
  }catch{return {temporary:true};}
}

export async function checkDomain(domain,fetcher=fetch){
  if(!validDomain(domain))return {status:'invalid_domain',detail:'Domain format needs review'};
  const mx=await lookup(domain,'MX',fetcher);
  if(mx.rateLimited)return {status:'retry',detail:'Resolver rate limited',pause:true};
  if(mx.temporary)return {status:'retry',detail:'Temporary DNS response'};
  if(mx.code===3)return {status:'nxdomain',detail:'DNS name does not exist'};
  const records=mx.answers.filter(a=>a.type===15).map(a=>String(a.data||'').trim());
  const nulls=records.filter(r=>/^0\s+\.$/.test(r));
  const routes=records.filter(r=>/^\d+\s+\S+$/.test(r)&&!r.endsWith(' .'));
  if(nulls.length&&routes.length)return {status:'retry',detail:'Conflicting MX response'};
  if(nulls.length)return {status:'null_mx',detail:'Domain explicitly does not accept mail'};
  if(routes.length)return {status:'mx_present',detail:'MX record exists'};
  if(records.length)return {status:'retry',detail:'Unexpected MX response'};
  // SMTP permits an implicit MX fallback to an address record when no explicit MX is present.
  const a=await lookup(domain,'A',fetcher);
  if(a.rateLimited)return {status:'retry',detail:'Resolver rate limited',pause:true};
  if(a.code===0&&a.answers.some(x=>x.type===1))return {status:'implicit_mx',detail:'Address-record fallback; mailbox not confirmed'};
  const aaaa=await lookup(domain,'AAAA',fetcher);
  if(aaaa.rateLimited)return {status:'retry',detail:'Resolver rate limited',pause:true};
  if(aaaa.code===0&&aaaa.answers.some(x=>x.type===28))return {status:'implicit_mx',detail:'Address-record fallback; mailbox not confirmed'};
  if(a.code===0&&aaaa.code===0)return {status:'no_mail_route',detail:'No MX or address fallback found'};
  return {status:'retry',detail:'Indeterminate address-record fallback'};
}

export function nextState(result,attempts,now){
  if(result.status!=='retry')return {status:result.status,next:0,detail:result.detail};
  if(attempts>=MAX_ATTEMPTS)return {status:'unknown',next:0,detail:'DNS result unresolved after retries'};
  return {status:'retry',next:now+(attempts===1?900:3600),detail:result.detail};
}

export async function runBatch(db){
  const now=Math.floor(Date.now()/1000),token=crypto.randomUUID();
  const lock=await db.prepare("UPDATE preview_dns_control SET lease_until=?,lease_token=? WHERE id=1 AND lease_until<=? AND paused_until<=?").bind(now+180,token,now,now).run();
  if(lock.meta.changes!==1)return;
  let paused=0,attempted=0,temporary=0;
  try{
    // Separate equality scans use the (status,next_attempt,domain) index.
    const {results:retry}=await db.prepare("SELECT domain,attempts FROM preview_email_domain_checks WHERE status='retry' AND next_attempt<=? ORDER BY next_attempt,domain LIMIT ?").bind(now,MAX_BATCH).all();
    const pending=retry.length<MAX_BATCH?(await db.prepare("SELECT domain,attempts FROM preview_email_domain_checks WHERE status='pending' AND next_attempt<=? ORDER BY next_attempt,domain LIMIT ?").bind(now,MAX_BATCH-retry.length).all()).results:[];
    const results=[...retry,...pending];
    const deadline=Date.now()+90000;
    for(let offset=0;offset<results.length&&Date.now()<deadline;offset+=CONCURRENCY){
      const current=results.slice(offset,offset+CONCURRENCY);
      const findings=await Promise.all(current.map(async row=>({row,result:await checkDomain(row.domain)})));
      attempted+=findings.length;temporary+=findings.filter(x=>x.result.status==='retry').length;
      await db.batch(findings.map(({row,result})=>{
        const attempts=row.attempts+1;
        const n=nextState(result,attempts,Math.floor(Date.now()/1000));
        return db.prepare("UPDATE preview_email_domain_checks SET status=?,attempts=?,next_attempt=?,checked_at=CURRENT_TIMESTAMP,detail=? WHERE domain=? AND attempts=?").bind(n.status,attempts,n.next,n.detail,row.domain,row.attempts);
      }));
      if(findings.some(x=>x.result.pause)||(attempted>=12&&temporary/attempted>.75)){
        paused=Math.floor(Date.now()/1000)+900;break;
      }
      if(offset+CONCURRENCY<results.length&&Date.now()<deadline)await sleep(PAUSE_MS);
    }
  }finally{
    await db.prepare("UPDATE preview_dns_control SET lease_until=0,lease_token='',paused_until=? WHERE id=1 AND lease_token=?").bind(paused,token).run();
  }
}

export default {
  fetch(){return new Response('Not found',{status:404,headers:{'Cache-Control':'no-store'}});},
  async scheduled(_event,env){await runBatch(env.DB);}
};
