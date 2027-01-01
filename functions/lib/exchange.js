const published="((kind='RFQ' AND state='Shared RFQ') OR (kind='Order' AND state='Shared order'))";
export async function exchange(req,db,action,actor,reply){
 const url=new URL(req.url), sid=actor.supplier_id;
 const fail=(error,status=400)=>reply({error},status);
 const today=new Date().toISOString().slice(0,10);
 if(req.method==='GET'){
  if(action==='file'||action==='admin-file'){
   const admin=action==='admin-file';
   const row=await db.prepare('SELECT pdf FROM preview_responses WHERE id=? AND pdf IS NOT NULL'+(admin?'':' AND supplier_id=?'))
    .bind(url.searchParams.get('id')||'',...admin?[]:[sid]).first();
   if(!row)return fail('Unavailable',404);
   return new Response(new Uint8Array(row.pdf),{headers:{'Content-Disposition':'attachment; filename="catalogue.pdf"','Content-Type':'application/octet-stream','X-Content-Type-Options':'nosniff','Cache-Control':'no-store','Content-Security-Policy':"sandbox; default-src 'none'"}});
  }
  if(!['board','inbox'].includes(action))return fail('Unsupported',405);
  const admin=action==='inbox';
  const query=db.prepare(`SELECT r.id,r.title,r.rfq,r.revision,r.price,r.currency,r.freight,r.lead,r.terms,r.created,s.company_name,r.author
    FROM preview_responses r JOIN suppliers s ON s.id=r.supplier_id ${admin?'':'WHERE r.supplier_id=?'} ORDER BY r.created DESC,r.id`);
  const items=await (admin?query:query.bind(sid)).all();
  if(admin)return reply({items:items.results});
  const requests=await db.prepare(`SELECT id,title,kind,revision,details,recorded FROM preview_current WHERE supplier_id=? AND ${published} ORDER BY seq DESC`).bind(sid).all();
  return reply({today,items:items.results,requests:requests.results.map(({details,...r})=>{
   const {quantity,unit,date,terms,specification,price,currency,freight}=JSON.parse(details);
   return {...r,quantity,unit,date,terms,specification,...r.kind==='Order'?{price,currency,freight}:{}};
  })});
 }
 if(req.method!=='POST'||req.headers.get('Origin')!==url.origin)return fail('Forbidden',403);
 const id=crypto.randomUUID();
 if(action==='upload'&&req.headers.get('Content-Type')==='application/pdf'){
  const title=(url.searchParams.get('title')||'').trim();
  if(!title||title.length>120)return fail('Enter a catalogue title.');
  const size=Number(req.headers.get('Content-Length'));
  if(!size||size>1048576)return fail('PDF limit is 1 MiB.',413);
  const bytes=new Uint8Array(await req.arrayBuffer()),decoder=new TextDecoder();
  if(bytes.length!==size||!decoder.decode(bytes.slice(0,5)).startsWith('%PDF-')||!decoder.decode(bytes.slice(-1024)).includes('%%EOF'))return fail('Choose a PDF file.');
  const saved=await db.prepare(`INSERT INTO preview_responses(id,supplier_id,author,title,pdf) SELECT ?,?,?,?,?
   WHERE (SELECT count(*) FROM preview_responses WHERE supplier_id=? AND pdf IS NOT NULL)<20`).bind(id,sid,actor.email,title,bytes.buffer,sid).run();
  return saved.meta.changes?reply({id},201):fail('Preview catalogue limit reached.',409);
 }
 if(action!=='quote'||req.headers.get('Content-Type')!=='application/json')return fail('Unsupported',415);
 const b=await req.json().catch(()=>null);
 if(!b||!['id','price','currency','freight','lead','terms'].every(k=>typeof b[k]==='string'&&b[k].length<=300)||
 !Number.isInteger(b.revision)||!/^\d{1,7}(\.\d{1,4})?$/.test(b.price)||+b.price<=0||!/^\d{1,8}(\.\d{1,2})?$/.test(b.freight)||
 !['USD','EUR','GBP','CAD','CNY'].includes(b.currency)||!b.lead.trim())return fail('Check price, freight, currency and lead time.');
 const saved=await db.prepare(`INSERT INTO preview_responses(id,supplier_id,author,title,rfq,revision,price,currency,freight,lead,terms)
 SELECT ?,supplier_id,?,title,id,revision,?,?,?,?,? FROM preview_current
 WHERE supplier_id=? AND id=? AND revision=? AND kind='RFQ' AND state='Shared RFQ'
 AND coalesce(json_extract(details,'$.date'),?)>=? ON CONFLICT DO NOTHING`)
 .bind(id,actor.email,b.price,b.currency,b.freight,b.lead,b.terms,sid,b.id,b.revision,today,today).run();
 return saved.meta.changes?reply({id},201):fail('Already quoted, changed or closed. Refresh the dashboard.',409);
}

