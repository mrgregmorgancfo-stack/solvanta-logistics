// The production operations database remains authoritative for suppliers and
// identities. The bulk-contact database remains authoritative for intake/DNS.
// Production-only projections merge the two without rewriting bulk addresses.
const directoryColumns=['contact_id','email','company_name','country','product_category','contact_name','job_title','phone_e164','verification_status','do_not_contact'];
const supplierColumns=['id','general_email','company_name','country','product_category'];
export const liveProjectionSchema=`
CREATE TABLE IF NOT EXISTS live_supplier_directory_projection(contact_id TEXT PRIMARY KEY,email TEXT,company_name TEXT,country TEXT,product_category TEXT,contact_name TEXT,job_title TEXT,phone_e164 TEXT,verification_status TEXT,do_not_contact INTEGER);
CREATE TABLE IF NOT EXISTS live_supplier_email_projection(id TEXT PRIMARY KEY,general_email TEXT,company_name TEXT,country TEXT,product_category TEXT);
CREATE TABLE IF NOT EXISTS live_contact_projection_state(id INTEGER PRIMARY KEY CHECK(id=1),digest TEXT NOT NULL);
CREATE VIEW IF NOT EXISTS live_contact_directory AS SELECT contact_id,email,company_name,country,product_category,contact_name,job_title,phone_e164,verification_status,do_not_contact FROM supplier_directory UNION ALL SELECT contact_id,email,company_name,country,product_category,contact_name,job_title,phone_e164,verification_status,do_not_contact FROM live_supplier_directory_projection;
CREATE VIEW IF NOT EXISTS live_contact_suppliers AS SELECT id,general_email,company_name,country,product_category FROM suppliers UNION ALL SELECT id,general_email,company_name,country,product_category FROM live_supplier_email_projection;
`;
export function liveContactDb(db){
 // Used only by the administrator-only contact directory and its summaries.
 return {prepare(sql){return db.prepare(sql.replace(/\bFROM supplier_directory\b/g,'FROM live_contact_directory').replace(/\bFROM suppliers\b/g,'FROM live_contact_suppliers'));}};
}
// Read a stable positional representation rather than hashing D1 result-object
// key order. The REST and Worker SDK representations need not order keys alike.
const snapshotQuery=(directory,suppliers,source)=>`SELECT
 (SELECT json_group_array(json_array(${directoryColumns.join(',')})) FROM
   (SELECT ${directoryColumns.join(',')} FROM ${directory}${source?" WHERE email IS NOT NULL AND trim(email)<>''":""} ORDER BY contact_id)) AS directory,
 (SELECT json_group_array(json_array(${supplierColumns.join(',')})) FROM
   (SELECT ${supplierColumns.join(',')} FROM ${suppliers}${source?" WHERE general_email IS NOT NULL AND trim(general_email)<>''":""} ORDER BY id)) AS suppliers`;
const sourceSql=snapshotQuery('supplier_directory','suppliers',true);
const projectionSql=snapshotQuery('live_supplier_directory_projection','live_supplier_email_projection',false);
function validSnapshot(row){
 if(!row||typeof row.directory!=='string'||typeof row.suppliers!=='string')throw new Error('Invalid snapshot result');
 return row;
}
async function stage(label,work){
 try{return await work();}
 catch(error){
  // Do not return raw D1 messages: they may contain record details.
  const err=new Error('Contact reconciliation failed: '+label,{cause:error});
  err.stage=label;
  throw err;
 }
}
async function refreshOnce(operations,contacts){
 const source=await stage('source-read',async()=>validSnapshot(await operations.prepare(sourceSql).first()));
 const payload=[JSON.parse(source.directory),JSON.parse(source.suppliers)];
 const digestBytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(payload)));
 const digest='v2:'+Array.from(new Uint8Array(digestBytes),v=>v.toString(16).padStart(2,'0')).join('');
 // The digest is written only after matching the authoritative snapshot, or
 // in the same atomic transaction as a complete projection rebuild.
 const state=await stage('projection-read',()=>contacts.prepare('SELECT digest,(SELECT count(*) FROM live_supplier_directory_projection) AS directory_count,(SELECT count(*) FROM live_supplier_email_projection) AS supplier_count FROM live_contact_projection_state WHERE id=1').first());
 if(state?.digest===digest&&state.directory_count===payload[0].length&&state.supplier_count===payload[1].length)return;
 const projected=await stage('projection-read',async()=>validSnapshot(await contacts.prepare(projectionSql).first()));
 if(source.directory===projected.directory&&source.suppliers===projected.suppliers){
  await stage('projection-write',()=>contacts.prepare('INSERT INTO live_contact_projection_state(id,digest) VALUES(1,?) ON CONFLICT(id) DO UPDATE SET digest=excluded.digest').bind(digest).run());
  return;
 }
 await stage('projection-write',async()=>{
  const statements=[contacts.prepare('DELETE FROM live_supplier_directory_projection'),contacts.prepare('DELETE FROM live_supplier_email_projection')];
  for(const [table,columns,rows] of [['live_supplier_directory_projection',directoryColumns,payload[0]],['live_supplier_email_projection',supplierColumns,payload[1]]]){
   // One JSON argument per batch avoids both the SQL parameter limit and
   // hundreds of individual statements when rebuilding larger projections.
   const select=columns.map((_,i)=>"json_extract(value,'$["+i+"]')").join(',');
   for(let start=0;start<rows.length;start+=100){
    statements.push(contacts.prepare('INSERT INTO '+table+' ('+columns.join(',')+') SELECT '+select+' FROM json_each(?)').bind(JSON.stringify(rows.slice(start,start+100))));
   }
  }
  statements.push(contacts.prepare('INSERT INTO live_contact_projection_state(id,digest) VALUES(1,?) ON CONFLICT(id) DO UPDATE SET digest=excluded.digest').bind(digest));
  await contacts.batch(statements);
 });
 await stage('projection-verify',async()=>{
  const latest=validSnapshot(await operations.prepare(sourceSql).first());
  const actual=validSnapshot(await contacts.prepare(projectionSql).first());
  if(latest.directory!==actual.directory||latest.suppliers!==actual.suppliers)throw new Error('Projection differs from authority');
 });
}
export async function refreshLiveContacts(operations,contacts){
 try{return await refreshOnce(operations,contacts);}
 catch{return await refreshOnce(operations,contacts);}
}
