const response=(data,status=200,headers={})=>Response.json(data,{status,headers:{'Cache-Control':'no-store',...headers}});
const deny=(status=403)=>response({error:'Access unavailable. Check your details or contact procurement.'},status);
const token=()=>crypto.randomUUID()+crypto.randomUUID();
const hash=async input=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(input))),n=>n.toString(16).padStart(2,'0')).join('');
const cookie=(value,age)=>({'Set-Cookie':'__Host-solvanta_partner='+value+'; Secure; HttpOnly; SameSite=Strict; Path=/; Max-Age='+age});
const eligible=` FROM preview_supplier_access a JOIN suppliers s ON s.id=a.supplier_id
 WHERE a.disabled=0 AND s.procurement_status='approved'
 AND EXISTS (SELECT 1 FROM supplier_contacts d WHERE d.supplier_id=a.supplier_id AND d.email=a.email COLLATE NOCASE AND d.verification_status='verified' AND d.do_not_contact=0)
 AND NOT EXISTS (SELECT 1 FROM preview_directory d WHERE d.email=a.email COLLATE NOCASE AND d.do_not_contact=1)`;

export async function partner(request,db,action,{getAdmin,hashPassword,verifyPassword,isRestricted=async()=>false}){
 try {
  const now=Math.floor(Date.now()/1000);
  const current=request.headers.get('Cookie')?.match(/(?:^|;\s*)__Host-solvanta_partner=([a-f0-9-]{72})(?:;|$)/)?.[1];
  if(['board','quote','upload','file','inbox','admin-file'].includes(action)){
    const admin=['inbox','admin-file'].includes(action);
    const actor=admin?await getAdmin():current&&await db.prepare('SELECT a.email,a.supplier_id'+eligible+' AND a.session_hash=? AND a.expires>?').bind(await hash(current),now).first();
    if(!actor||(admin&&actor.role!=='admin')||(!admin&&await isRestricted(actor.email)))return deny(401);
    const {exchange}=await import('./exchange.js');
    return await exchange(request,db,action,actor,response);
  }
  if(action==='me'&&request.method==='GET'){
    if(!current)return deny(401);
    const row=await db.prepare('SELECT a.email,s.company_name,s.country,s.product_category'+eligible+' AND a.session_hash=? AND a.expires>?').bind(await hash(current),now).first();
    return row&&!await isRestricted(row.email)?response(row):deny(401);
  }
  if(request.method!=='POST'||request.headers.get('Origin')!==new URL(request.url).origin||request.headers.get('Content-Type')!=='application/json')return deny();
  if(action==='logout'){
    if(current)await db.prepare('UPDATE preview_supplier_access SET session_hash=NULL,expires=NULL WHERE session_hash=?').bind(await hash(current)).run();
    return response({ok:true},200,cookie('',0));
  }
  const body=await request.json().catch(()=>null);
  const email=typeof body?.email==='string'?body.email.trim().toLowerCase():'';
  if(!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)||email.length>254)return deny(400);
  if(action==='invite'||action==='disable'){
    const admin=await getAdmin();
    if(admin?.role!=='admin')return deny();
    if(action==='disable'){
      await db.prepare('UPDATE preview_supplier_access SET disabled=1,session_hash=NULL,invite_hash=NULL WHERE email=?').bind(email).run();
      return response({ok:true});
    }
    if(await isRestricted(email))return deny();
    const code=token();
    const result=await db.prepare(`INSERT OR IGNORE INTO preview_supplier_access(email,supplier_id,invited_by,issued,invite_hash)
      SELECT ?,s.id,?,?,? FROM suppliers s WHERE s.id=? AND s.procurement_status='approved'
      AND EXISTS(SELECT 1 FROM supplier_contacts c WHERE c.supplier_id=s.id AND c.email=? COLLATE NOCASE AND c.verification_status='verified' AND c.do_not_contact=0)
      AND NOT EXISTS(SELECT 1 FROM preview_directory WHERE email=? COLLATE NOCASE AND do_not_contact=1)
      ON CONFLICT(email) DO UPDATE SET invite_hash=excluded.invite_hash,issued=excluded.issued,invited_by=excluded.invited_by
      WHERE preview_supplier_access.digest IS NULL AND preview_supplier_access.disabled=0 AND preview_supplier_access.supplier_id=excluded.supplier_id`)
      .bind(email,admin.id,now,await hash(code),String(body.supplier_id),email,email).run();
    return result.meta.changes===1?response({code},201):deny();
  }
  const password=body?.password;
  if(!['activate','login'].includes(action)||typeof password!=='string'||password.length<12||password.length>128)return deny(400);
  const row=await db.prepare('SELECT a.*'+eligible+' AND a.email=?').bind(email).first();
  if(!row||await isRestricted(email))return deny(401);
  if(action==='activate'){
    if(!row.invite_hash||row.issued+86400<=now||typeof body.code!=='string'||await hash(body.code)!==row.invite_hash)return deny(401);
    const p=await hashPassword(password);
    const r=await db.prepare('UPDATE preview_supplier_access SET salt=?, digest=?, invite_hash=NULL WHERE email=? AND invite_hash=? AND disabled=0').bind(p.salt,p.hash,email,row.invite_hash).run();
    return r.meta.changes===1?response({ok:true}):deny();
  }
  if(!row.digest)return deny(401);
  const attempt=await db.prepare(`UPDATE preview_supplier_access SET attempts=CASE WHEN retry_at<=? THEN 1 ELSE attempts+1 END,
    retry_at=CASE WHEN retry_at<=? THEN ? ELSE retry_at END WHERE email=? AND disabled=0 AND (attempts<5 OR retry_at<=?)`).bind(now,now,now+900,email,now).run();
  if(!attempt.meta.changes)return deny(429);
  if(!await verifyPassword(password,row.salt,row.digest))return deny(401);
  const session=token();
  const saved=await db.prepare('UPDATE preview_supplier_access SET session_hash=?,expires=?,attempts=0,retry_at=0 WHERE email=? AND disabled=0 AND digest=?').bind(await hash(session),now+3600,email,row.digest).run();
  return saved.meta.changes===1?response({ok:true},200,cookie(session,3600)):deny();
 }catch{return deny(503);}
}

