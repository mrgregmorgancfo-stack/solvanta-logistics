import {checkout,draft,probe,stripeReady} from './providers.js';
// Isolated sandbox. No outbound transport or production hosts.
export async function desk(request,db,{hashPassword,verifyPassword,getAdmin,env={}}){
 const url=new URL(request.url);
 const send=(body,status=200,headers={})=>Response.json(body,{status,headers:{'Cache-Control':'no-store',...headers}});
 const error=(message,status=400)=>send({error:message},status);
 if(url.origin!=='https://platform-preview.solvanta-logistics.pages.dev')return error('Open the platform-preview address.',403);
 if(request.method!=='POST'||request.headers.get('Origin')!==url.origin||!request.headers.get('Content-Type')?.startsWith('application/json'))return error('Invalid request.',403);
 if(Number(request.headers.get('Content-Length'))>4096)return error('Request too large',413);
 const b=await request.json().catch(()=>null);
 if(!b||typeof b.action!=='string')return error('Invalid request');
 const q=(sql,...v)=>db.prepare(sql).bind(...v);
 const now=Math.floor(Date.now()/1000);
 const digest=async s=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s))),x=>x.toString(16).padStart(2,'0')).join('');
 const key=await digest(request.headers.get('Cookie')?.match(/(?:^|; *)__Host-desk=([^;]+)/)?.[1]||'');
 const cookie=(token,age)=>({'Set-Cookie':'__Host-desk='+token+'; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age='+age});
 if(b.action==='logout'){
  await q('DELETE FROM platform_sessions WHERE token=?',key).run();
  return send({},200,cookie('',0))
 }
 if(['register','login'].includes(b.action)){
  if(typeof b.handle!=='string'||!/^[a-z0-9_-]{4,32}$/i.test(b.handle)||typeof b.password!=='string'||b.password.length<12||b.password.length>128)return error('Use a 4–32 character username and a 12–128 character password.');
  const handle=b.handle.toLowerCase();
  const bucket=await digest((request.headers.get('CF-Connecting-IP')||'local')+':'+Math.floor(now/600));
  const limit=await q('INSERT INTO platform_limits VALUES(?,1,?) ON CONFLICT(bucket) DO UPDATE SET hits=hits+1 RETURNING hits',bucket,now+600).first();
  if(limit.hits>20)return error('Try again in ten minutes.',429);
  let user=await q('SELECT * FROM platform_clients WHERE handle=?',handle).first();
  if(b.action==='register'){
   const {salt,hash}=await hashPassword(b.password);
   user=await q('INSERT OR IGNORE INTO platform_clients VALUES(?,?,?,?) RETURNING id',crypto.randomUUID(),handle,salt,hash).first();
   if(!user)return error('Choose another username or sign in.',409);
  }else if(!user||!await verifyPassword(b.password,user.salt,user.digest))return error('Check your username and password.',401);
  const token=crypto.randomUUID()+crypto.randomUUID();
  await db.batch([q('DELETE FROM platform_sessions WHERE expires<=? OR token=?',now,key),q('DELETE FROM platform_limits WHERE expires<=?',now),q('INSERT INTO platform_sessions VALUES(?,?,?)',await digest(token),user.id,now+7200)]);
  return send({handle},200,cookie(token,7200))
 }
 const client=await q('SELECT id,handle FROM platform_sessions s JOIN platform_clients c ON c.id=s.owner WHERE token=? AND expires>?',key,now).first();
 const privileged=['dispatch','probe','draft'].includes(b.action);
 const staff= privileged ? await getAdmin():null;
 if(privileged&&staff?.role!=='admin')return error('Administrator access required.',403);
 if(!client&&!staff)return error('Sign in to continue.',401);
 if(b.action==='probe')return send(await probe(env));
 if(['draft','checkout','confirm'].includes(b.action)){
  if(typeof b.ref!=='string')return error('Select a booking.');
  const row=staff?await q('SELECT * FROM platform_loads WHERE ref=?',b.ref).first():await q('SELECT * FROM platform_loads WHERE ref=? AND owner=?',b.ref,client.id).first();
  if(!row)return error('Booking unavailable.',404);
  try{
   if(b.action==='draft')return send(await draft(env,row));
   if(b.action==='checkout')return send(await checkout(env,row));
   if(typeof b.session!=='string')return error('Invalid session.');
   const paid=await checkout(env,row,b.session);
   const changed=await q('UPDATE platform_loads SET paid=2 WHERE ref=? AND owner=? AND paid=0',row.ref,client.id).run();
   return changed.meta.changes?send(paid):error('Refresh payment status.',409)
  }catch{return error('Provider not configured or confirmation unavailable. Check the staff overview.',503)}
 }
 if(b.action==='list'||b.action==='dispatch'){
  const sql='SELECT l.*, (SELECT json_group_array(json_object(\'stage\',stage,\'at\',at)) FROM platform_events e WHERE e.ref=l.ref) history FROM platform_loads l ';
  const rows=staff?await q(sql+'ORDER BY created DESC LIMIT 100').all():await q(sql+'WHERE owner=? ORDER BY created DESC LIMIT 100',client.id).all();
  return send({stripe:stripeReady(env),handle:client?.handle,loads:rows.results.map(({owner,history,...r})=>({...r,history:JSON.parse(history)}))})
 }
 if(b.action==='book'){
  if(![0,1].includes(b.lane)||![0,1].includes(b.priority)||!Number.isInteger(b.kg)||b.kg<1||b.kg>20000||typeof b.ref!=='string'||!/^TEST-[A-F0-9]{24}$/.test(b.ref))return error('Check the route and weight.');
  const cents=Math.round(((b.lane?18000:7500)+b.kg*(b.lane?55:25))*(b.priority?1.3:1));
  const result=await q('INSERT OR IGNORE INTO platform_loads(ref,owner,lane,kg,priority,cents) VALUES(?,?,?,?,?,?)',b.ref,client.id,b.lane,b.kg,b.priority,cents).run();
  if(!result.meta.changes)return error('Already booked. Refresh your history.',409);
  return send({ref:b.ref})
 }
 if(typeof b.ref!=='string')return error('Invalid shipment.');
 let result;
 if(b.action==='pay')result=await q('UPDATE platform_loads SET paid=1 WHERE ref=? AND owner=? AND paid=0',b.ref,client.id).run();
 else if(b.action==='advance'&&Number.isInteger(b.stage))result=await q('UPDATE platform_loads SET stage=stage+1 WHERE ref=? AND owner=? AND stage=? AND stage<5',b.ref,client.id,b.stage).run();
 else return error('Unknown action.');
 return result.meta.changes?send({ok:true}):error('Shipment unavailable or already updated.',409)
}