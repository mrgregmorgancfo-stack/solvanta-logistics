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
async function refreshOnce(operations,contacts){
 const [directory,suppliers]=await Promise.all([
  operations.prepare('SELECT '+directoryColumns.join(',')+" FROM supplier_directory WHERE email IS NOT NULL AND trim(email)<>'' ORDER BY contact_id").all(),
  operations.prepare('SELECT '+supplierColumns.join(',')+" FROM suppliers WHERE general_email IS NOT NULL AND trim(general_email)<>'' ORDER BY id").all()
 ]);
 const payload=[directory.results,suppliers.results];
 const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(payload)));
 const digest=Array.from(new Uint8Array(bytes),v=>v.toString(16).padStart(2,'0')).join('');
 const current=await contacts.prepare('SELECT digest FROM live_contact_projection_state WHERE id=1').first();
 if(current?.digest===digest)return;
 const statements=[contacts.prepare('DELETE FROM live_supplier_directory_projection'),contacts.prepare('DELETE FROM live_supplier_email_projection')];
 for(const [table,columns,rows] of [['live_supplier_directory_projection',directoryColumns,payload[0]],['live_supplier_email_projection',supplierColumns,payload[1]]]){
  for(let start=0;start<rows.length;start+=Math.floor(90/columns.length)){
   const batch=rows.slice(start,start+Math.floor(90/columns.length));
   const values=batch.map(()=> '('+columns.map(()=>'?').join(',')+')').join(',');
   statements.push(contacts.prepare('INSERT INTO '+table+' ('+columns.join(',')+') VALUES '+values).bind(...batch.flatMap(row=>columns.map(key=>row[key]??null))));
  }
 }
 statements.push(contacts.prepare('INSERT INTO live_contact_projection_state(id,digest) VALUES(1,?) ON CONFLICT(id) DO UPDATE SET digest=excluded.digest').bind(digest));
 // D1 batch is atomic; only reconstructible projections are replaced.
 await contacts.batch(statements);
}

// Reconciliation may encounter a temporary D1 failure. Retry the same atomic
// operation once while keeping the contact API closed if both attempts fail.
export async function refreshLiveContacts(operations,contacts){
 try{return await refreshOnce(operations,contacts);}
 catch{ return await refreshOnce(operations,contacts); }
}
