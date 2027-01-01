import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {allContacts, csvCell, directorySql, directorySummarySql, classifiedSql, filters} from '../functions/lib/all-contacts.js';
import {procurement} from '../functions/lib/procurement.js';

function fixture(){
  const sql=new DatabaseSync(':memory:');
  sql.exec(`
    CREATE TABLE suppliers(id TEXT PRIMARY KEY, company_name TEXT, country TEXT, product_category TEXT, general_email TEXT);
    CREATE TABLE supplier_directory(contact_id TEXT PRIMARY KEY, email TEXT, company_name TEXT, contact_name TEXT, job_title TEXT,
      country TEXT, product_category TEXT, phone_e164 TEXT, verification_status TEXT, do_not_contact INTEGER);
    CREATE TABLE preview_email_domain_checks(domain TEXT PRIMARY KEY,status TEXT,checked_at TEXT);
    CREATE TABLE preview_intake(email TEXT PRIMARY KEY COLLATE NOCASE, company TEXT,country TEXT,contact_name TEXT,job_title TEXT,phone TEXT,evidence TEXT,restricted INTEGER,source TEXT);
    INSERT INTO suppliers VALUES ('s1','One','Japan','Motors','sales@example.test'),('s2','General only','China','Parts','general@example.test');
    INSERT INTO supplier_directory VALUES
      ('c1',' Sales@Example.TEST ','One','Salesperson','Sales manager','Japan','Motors',NULL,'verified',0),
      ('c2','restricted@example.test','Two',NULL,NULL,'China','Parts',NULL,'verified',0),
      ('c3','UNVERIFIED@example.test','Three',NULL,NULL,'Vietnam','Parts',NULL,'unverified',0),
      ('c4',NULL,'Missing',NULL,NULL,NULL,NULL,NULL,'verified',0);
    INSERT INTO preview_intake VALUES
      ('sales@example.test','One intake','Japan',NULL,NULL,NULL,'verified_business_domain',0,'legacy text'),
      ('RESTRICTED@example.test','Two intake','China','Named','CEO',NULL,'free_provider',1,'{"product_match":"Car parts"}'),
      ('unverified@example.test','Three intake','Vietnam',NULL,NULL,NULL,'unknown',0,'{}'),
      (' SEPARATE@example.test ','Another','Taiwan',NULL,'Sales rep',NULL,'verified_business_domain',0,'{"product_match":"Bumpers"}');
  `);
  const add=sql.prepare("INSERT INTO preview_intake VALUES(?, 'Bulk', 'Japan', NULL, 'Manager', NULL, 'verified_business_domain', 0, '{}')");
  for(let i=0;i<30;i++) add.run('bulk'+String(i).padStart(2,'0')+'@example.test');
  return {sql,db:{prepare(text){return {first:async()=>sql.prepare(text).get(),bind(...args){return {all:async()=>({results:sql.prepare(text).all(...args)}),first:async()=>sql.prepare(text).get(...args)}}}}}};
}
const admin={email:'admin@example.test',role:'admin'};
const req=(qs='',method='GET')=>new Request('https://feature-supplier-management.solvanta-logistics.pages.dev/api/procurement?view=AllContacts&'+qs,{method});
test('directory is unique across sources, case and whitespace; restricted wins',()=>{
  const {sql}=fixture();
  const all=sql.prepare(directorySql+' SELECT * FROM directory ORDER BY email').all();
  assert.equal(all.length,35);
  assert.equal(new Set(all.map(r=>r.email)).size,35);
  assert.equal(all.find(r=>r.email==='restricted@example.test').status,'Restricted');
  assert.equal(all.find(r=>r.email==='restricted@example.test').product_category,'Car parts');
  assert.equal(all.find(r=>r.email==='sales@example.test').company_name,'One');
  assert.equal(all.find(r=>r.email==='general@example.test').status,'Unverified');
  assert.equal(all.find(r=>r.email==='separate@example.test').product_category,'Bumpers');
});
test('page totals, search and combined filters, out of range',async()=>{
  const {db}=fixture();
  const a=await (await procurement(req(),db,admin)).json();
  const b=await (await allContacts(req('page=2'),db,admin)).json();
  assert.equal(a.total,35);assert.equal(a.rows.length,25);assert.equal(b.rows.length,10);
  assert.equal(new Set([...a.rows,...b.rows].map(x=>x.email)).size,35);
  const filtered=await (await allContacts(req('status=Restricted&country=china&category=car&company=two&title=ceo&q=Named'),db,admin)).json();
  assert.equal(filtered.total,1);
  assert.equal((await (await allContacts(req('page=99'),db,admin)).json()).total,35);
  assert.equal((await (await allContacts(req('q=%25'),db,admin)).json()).total,0);
  assert.equal((await allContacts(req('status=invalid'),db,admin)).status,400);
});
test('exports use same filter and include every match, including beyond page one',async()=>{
  const {db}=fixture();
  const csv=await allContacts(req('format=csv&country=Japan&page=2'),db,admin);
  assert.equal(csv.status,200);assert.match(csv.headers.get('content-disposition'),/\.csv"/);
  assert.equal(csv.headers.get('cache-control'),'private, no-store');
  const lines=(await csv.text()).trim().split('\r\n');
  assert.equal(lines.length,32);assert.match(lines[0],/"Status"/);
  const txt=await allContacts(req('format=txt'),db,admin);
  const emails=(await txt.text()).trim().split('\n');
  assert.equal(emails.length,35);assert.equal(new Set(emails).size,35);
  assert.ok(emails.includes('restricted@example.test'));
  const subset=await allContacts(req('format=txt&status=Restricted'),db,admin);
  assert.equal(await subset.text(),'restricted@example.test\n');
  const empty=await allContacts(req('format=txt&q=nomatch'),db,admin);
  assert.equal(await empty.text(),'');
  const emptyCsv=await allContacts(req('format=csv&q=nomatch'),db,admin);
  assert.equal((await emptyCsv.text()).trim().split('\r\n').length,1);
  assert.equal((await allContacts(req('format=other'),db,admin)).status,400);
});
test('no directory/export data for non-admin; read-only API',async()=>{
  const {db}=fixture();
  assert.equal((await allContacts(req('format=csv'),db,{role:'supplier'})).status,403);
  assert.equal((await allContacts(req('format=txt'),db,null)).status,403);
  assert.equal((await allContacts(req('', 'POST'),db,admin)).status,405);
});
test('CSV protects formulas and escapes quotes; malformed TXT fails safely',async()=>{
  assert.equal(csvCell('=1+1'),'"\'=1+1"');
  assert.equal(csvCell('  @SUM(1)'),'"\'  @SUM(1)"');
  assert.equal(csvCell('ACME, "Inc"'),'"ACME, ""Inc"""');
  const {sql,db}=fixture();
  sql.prepare("INSERT INTO preview_intake VALUES(?,NULL,NULL,NULL,NULL,NULL,'unknown',1,'{}')").run('bad\naddress@example.test');
  assert.equal((await allContacts(req('format=txt'),db,admin)).status,422);
});

test('multiple provider exclusions are exact, case-insensitive and preserve status',async()=>{
  const {sql,db}=fixture();
  const add=sql.prepare("INSERT INTO preview_intake VALUES(?, 'Provider sample', 'Japan', NULL, NULL, NULL, 'verified_business_domain', ?, '{}')");
  for(const [email,restricted] of [
    ['sales@GMAIL.COM',1],['contact@googlemail.com',0],['supplier@yahoo.co.jp',1],
    ['hello@ymail.com',0],['sales@hotmail.com',1],['sales@hotmail.fr',0],
    ['sales@outlook.com',0],['sales@proton.me',0],['sales@notgmail.com',0],
    ['gmail.com@supplier.example',0],['sales@yahoo.com.example',0],['sales@custom.test',0]
  ]) add.run(email,restricted);
  const full=await (await allContacts(req(),db,admin)).json();
  assert.equal(full.total,47);
  const gmail=(await (await allContacts(req('excludeProviders=gmail'),db,admin)).json()).total;
  assert.equal(gmail,45);
  const combo='excludeProviders=gmail%2Cyahoo%2Chotmail';
  const filtered=await (await allContacts(req(combo),db,admin)).json();
  assert.equal(filtered.total,41);
  const txt=await allContacts(req(combo+'&format=txt&page=2'),db,admin);
  const emails=(await txt.text()).trim().split('\n');
  assert.equal(emails.length,41);assert.equal(new Set(emails).size,41);
  assert.ok(emails.includes('sales@outlook.com'));assert.ok(emails.includes('sales@notgmail.com'));
  assert.ok(emails.includes('gmail.com@supplier.example'));assert.ok(emails.includes('sales@yahoo.com.example'));
  for(const excluded of ['gmail.com','googlemail.com','yahoo.co.jp','ymail.com','hotmail.com','hotmail.fr']) assert.ok(!emails.some(e=>e.endsWith('@'+excluded)));
  const csv=await allContacts(req(combo+'&format=csv'),db,admin);
  assert.equal((await csv.text()).trim().split('\r\n').length,42);
  const restricted=await (await allContacts(req(combo+'&status=Restricted'),db,admin)).json();
  assert.equal(restricted.total,1);assert.equal(restricted.rows[0].status,'Restricted');
  const search=await (await allContacts(req(combo+'&q=outlook'),db,admin)).json();
  assert.equal(search.total,1);
  const custom=await allContacts(req('excludeProviders=outlook%2Cproton&excludeDomains=%40CUSTOM.TEST%3B%20NotGmail.com&format=txt'),db,admin);
  const customEmails=(await custom.text()).trim().split('\n');
  assert.equal(customEmails.length,43);
  assert.ok(!customEmails.includes('sales@custom.test'));
  assert.ok(!customEmails.includes('sales@notgmail.com'));
  assert.ok(!customEmails.includes('sales@outlook.com'));
  assert.ok(!customEmails.includes('sales@proton.me'));
  assert.equal((await allContacts(req('excludeProviders=unknown'),db,admin)).status,400);
  assert.equal((await allContacts(req('excludeDomains=bad%20domain'),db,admin)).status,400);
  assert.equal((await (await allContacts(req(),db,admin)).json()).total,47);
});

test('provider catalog, NetEase aliases, exact domains, sort and exports',async()=>{
  const {sql,db}=fixture();
  const add=sql.prepare("INSERT INTO preview_intake VALUES(?, 'Provider supplier', 'China', NULL, NULL, NULL, 'verified_business_domain', ?, '{}')");
  for(const [email,restricted] of [
    ['a@163.com',1],['b@126.com',0],['c@yeah.net',1],['d@vip.163.com',0],
    ['e@naver.com',0],['f@GMAIL.COM',0],['g@other-company.test',0],
    ['netease@notnetease.test',0],['h@yahoo.co.jp',0],['i@gmail.com.example',0]
  ]) add.run(email,restricted);
  const net=await (await allContacts(req('provider=NetEase&sort=provider-asc'),db,admin)).json();
  assert.equal(net.total,4);
  assert.ok(net.rows.every(r=>r.provider==='NetEase (163 / 126 Mail)'));
  const alias=await (await allContacts(req('provider=126'),db,admin)).json();
  assert.equal(alias.total,4);
  const exact=await (await allContacts(req('provider=126.com'),db,admin)).json();
  assert.equal(exact.total,1);assert.equal(exact.rows[0].email,'b@126.com');
  const restricted=await (await allContacts(req('provider=NetEase&status=Restricted'),db,admin)).json();
  assert.equal(restricted.total,2);
  const excluded=await (await allContacts(req('provider=NetEase&excludeProviders=netease'),db,admin)).json();
  assert.equal(excluded.total,0);
  const brand=await (await allContacts(req('provider=Gmail'),db,admin)).json();
  assert.equal(brand.total,1);assert.equal(brand.rows[0].email,'f@gmail.com');
  const custom=await (await allContacts(req('provider=other-company.test'),db,admin)).json();
  assert.equal(custom.total,1);assert.equal(custom.rows[0].provider,'other-company.test');
  const cat=await (await allContacts(req('format=providers'),db,admin)).json();
  assert.ok(cat.providers.length>=40);assert.ok(cat.providers.some(p=>p.name.startsWith('NetEase')));
  assert.ok(cat.domains.some(d=>d.domain==='other-company.test'&&d.contacts===1));
  assert.equal((await allContacts(req('format=providers'),db,{role:'supplier'})).status,403);
  const asc=await (await allContacts(req('sort=provider-asc'),db,admin)).json();
  const next=await (await allContacts(req('sort=provider-asc&page=2'),db,admin)).json();
  const display=[...asc.rows,...next.rows];
  assert.equal(display.length,45);
  assert.ok(display.every((r,i)=>i===0||display[i-1].provider.toLowerCase()<=r.provider.toLowerCase()));
  const t=await allContacts(req('sort=provider-asc&format=txt'),db,admin);
  assert.deepEqual((await t.text()).trim().split('\n').sort(),display.map(r=>r.email).sort());
  const desc=await (await allContacts(req('sort=provider-desc'),db,admin)).json();
  assert.ok(desc.rows.every((r,i)=>i===0||desc.rows[i-1].provider.toLowerCase()>=r.provider.toLowerCase()));
  const csv=await allContacts(req('provider=NetEase&sort=provider-desc&format=csv'),db,admin);
  const lines=(await csv.text()).trim().split('\r\n');
  assert.equal(lines.length,5);assert.match(lines[0],/Email provider \/ domain/);
  assert.ok(lines.slice(1).every(row=>row.includes('NetEase (163 / 126 Mail)')));
  assert.equal((await allContacts(req('sort=invalid'),db,admin)).status,400);
});

test('multi-provider inclusion is a union, deduplicated across brands, aliases and exact domains',async()=>{
  const {sql,db}=fixture();
  const add=sql.prepare("INSERT INTO preview_intake VALUES(?, 'Provider sample','China',NULL,NULL,NULL,'verified_business_domain',?,'{}')");
  for(const [email,restricted] of [
    ['a@163.com',1],['b@126.com',0],['c@googlemail.com',0],['d@GMAIL.COM',0],
    ['e@yahoo.co.jp',1],['f@other.test',0],['gmail.com@company.test',0],['g@163.com.example',0]
  ]) add.run(email,restricted);
  // Additional addresses cross a page boundary so exports must not be limited to page 1.
  for(let i=0;i<30;i++)add.run('multi'+String(i).padStart(2,'0')+'@gmail.com',0);
  const qs=new URLSearchParams({includeProviders:JSON.stringify(['brand:netease','brand:gmail','domain:163.com','brand:NETEASE','domain:gmail.com']),sort:'provider-asc'});
  const first=await (await allContacts(req(qs.toString()),db,admin)).json();
  const second=await (await allContacts(req(qs+'&page=2'),db,admin)).json();
  const displayed=[...first.rows,...second.rows];
  assert.equal(first.total,34);assert.equal(first.rows.length,25);assert.equal(second.rows.length,9);
  assert.equal(new Set(displayed.map(r=>r.email)).size,34);
  assert.ok(displayed.every(r=>['NetEase (163 / 126 Mail)','Gmail'].includes(r.provider)));
  const txt=await allContacts(req(qs+'&format=txt&page=2'),db,admin);
  const emails=(await txt.text()).trim().split('\n');
  assert.deepEqual(emails.sort(),displayed.map(r=>r.email).sort());
  assert.ok(!emails.includes('e@yahoo.co.jp'));
  assert.ok(!emails.includes('gmail.com@company.test'));
  assert.ok(!emails.includes('g@163.com.example'));
  const csv=await allContacts(req(qs+'&format=csv'),db,admin);
  assert.equal((await csv.text()).trim().split('\r\n').length,35);
  const excluded=await (await allContacts(req(qs+'&excludeProviders=gmail'),db,admin)).json();
  assert.equal(excluded.total,2);assert.ok(excluded.rows.every(r=>r.provider.startsWith('NetEase')));
  const restricted=await (await allContacts(req(qs+'&status=Restricted'),db,admin)).json();
  assert.equal(restricted.total,1);assert.equal(restricted.rows[0].status,'Restricted');
  const noMatch=new URLSearchParams({includeProviders:JSON.stringify(['domain:nonexistent.test'])});
  assert.equal((await (await allContacts(req(noMatch),db,admin)).json()).total,0);
  const empty=new URLSearchParams({includeProviders:'[]'});
  assert.equal((await (await allContacts(req(empty),db,admin)).json()).total,73);
  for(const invalid of ['not-json','{}','[1]','["brand:unknown"]','["domain:not a domain"]','["gmail"]']){
    const bad=new URLSearchParams({includeProviders:invalid});
    assert.equal((await allContacts(req(bad),db,admin)).status,400);
  }
  assert.equal((await allContacts(req(qs+'&format=csv'),db,{role:'supplier'})).status,403);
});

test('bulk known, matching search and Others form a complete, deduplicated union',async()=>{
  const {sql,db}=fixture();
  const add=sql.prepare("INSERT INTO preview_intake VALUES(?, 'Bulk provider','Japan',NULL,NULL,NULL,'verified_business_domain',?,'{}')");
  for(const [email,restricted] of [
    ['a@gmail.com',0],['b@googlemail.com',0],['c@163.com',1],['d@yahoo.co.jp',0],
    ['e@outlook.com',0],['f@mail.com',0],['g@gmail.com.example',0],['legacy-no-at',1]
  ])add.run(email,restricted);
  for(let i=0;i<120;i++)add.run('sales@bulksearch-'+String(i).padStart(3,'0')+'.test',0);
  const select=(choices,extra={})=>new URLSearchParams({includeProviders:JSON.stringify(choices),...extra});
  const page=async(choices,extra)=>await(await allContacts(req(select(choices,extra)),db,admin)).json();
  const txt=async(choices,extra)=>{const response=await allContacts(req(select(choices,{...extra,format:'txt'})),db,admin);assert.equal(response.status,200);return (await response.text()).trim().split('\n').filter(Boolean);};
  const known=await txt(['known:all']);
  const others=await txt(['others']);
  const all=await txt(['known:all','others']);
  assert.equal(known.length,6);assert.equal(others.length,157);assert.equal(all.length,163);
  assert.equal(new Set([...known,...others]).size,163);
  assert.ok(others.includes('legacy-no-at'));assert.ok(others.includes('g@gmail.com.example'));
  assert.ok(!others.some(e=>known.includes(e)));
  assert.deepEqual(all.sort(),(await txt([])).sort());
  const matches=await txt(['match:bulksearch']);
  assert.equal(matches.length,120);assert.equal(new Set(matches).size,120);
  assert.equal((await page(['match:bulksearch'])).total,120);
  const matchedGmail=await txt(['match:gmail','brand:gmail','domain:gmail.com']);
  assert.equal(matchedGmail.length,3);assert.ok(matchedGmail.includes('g@gmail.com.example'));
  const alias=await txt(['match:netease','domain:163.com','match:bulksearch']);
  assert.equal(alias.length,121);assert.equal(new Set(alias).size,121);
  assert.equal((await page(['known:all','others'],{excludeProviders:'gmail'})).total,161);
  assert.equal((await page(['others'],{status:'Restricted'})).total,2);
  const c=await allContacts(req(select(['match:bulksearch'],{format:'csv',sort:'provider-desc'})),db,admin);
  assert.equal((await c.text()).trim().split('\r\n').length,121);
  assert.equal((await page(['match:no-such-provider'])).total,0);
  assert.equal((await allContacts(req(select(['match:'])),db,admin)).status,400);
});

test('provider count catalogue reflects applied facets, ignores inclusion, and matches export totals',async()=>{
  const {sql,db}=fixture();
  const add=sql.prepare("INSERT INTO preview_intake VALUES(?, 'Count supplier', ?, NULL, NULL, NULL, 'verified_business_domain', ?, '{}')");
  for(const [email,country,restricted] of [
    ['a@gmail.com','China',1],['b@googlemail.com','China',0],['c@163.com','China',1],
    ['d@126.com','Japan',0],['e@yahoo.co.jp','China',1],['f@custom.test','China',1],
    ['legacy-no-at','China',1]
  ])add.run(email,country,restricted);
  const catalogue=async(extra={})=>(await(await allContacts(req(new URLSearchParams({format:'providers',...extra})),db,admin)).json());
  const all=await catalogue();
  assert.deepEqual(all.stats,{total:42,known:5,others:37});
  assert.equal(all.providers.find(p=>p.name==='Gmail').contacts,2);
  assert.equal(all.providers.find(p=>p.name.startsWith('NetEase')).contacts,2);
  assert.equal(all.providers.find(p=>p.name==='Hotmail').contacts,0);
  assert.equal(all.domains.find(d=>d.domain==='gmail.com').contacts,1);
  assert.equal(all.domains.find(d=>d.domain==='').selectable,false);
  assert.equal(all.domains.reduce((n,d)=>n+d.contacts,0),42);
  const selected=JSON.stringify(['brand:netease']);
  const facets={country:'China',status:'Restricted',excludeProviders:'gmail'};
  const filtered=await catalogue({...facets,includeProviders:selected,provider:'Gmail'});
  assert.deepEqual(filtered.stats,{total:5,known:2,others:3});
  assert.equal(filtered.providers.find(p=>p.name==='Gmail').contacts,0);
  assert.equal(filtered.providers.find(p=>p.name.startsWith('NetEase')).contacts,1);
  assert.equal(filtered.providers.find(p=>p.name==='Yahoo').contacts,1);
  const netease=await(await allContacts(req(new URLSearchParams({...facets,includeProviders:selected})),db,admin)).json();
  assert.equal(netease.total,filtered.providers.find(p=>p.name.startsWith('NetEase')).contacts);
  const others=await(await allContacts(req(new URLSearchParams({...facets,includeProviders:'["others"]',format:'txt'})),db,admin)).text();
  assert.equal(others.trim().split('\n').length,filtered.stats.others);
  const q=await catalogue({q:'netease'});
  assert.deepEqual(q.stats,{total:2,known:2,others:0});
  const empty=await catalogue({country:'Unlisted'});
  assert.deepEqual(empty.stats,{total:0,known:0,others:0});
  assert.ok(empty.providers.every(p=>p.contacts===0));
  assert.equal((await allContacts(req('format=providers&status=invalid'),db,admin)).status,400);
  assert.equal((await allContacts(req('format=providers'),db,{role:'supplier'})).status,403);
});


test('dashboard email summary matches exact deduplicated directory status totals',async()=>{
  const {sql,db}=fixture();
  sql.exec(`INSERT INTO preview_intake VALUES ('public@example.test',NULL,NULL,NULL,NULL,NULL,'verified_public_business_email',0,'test'),('heldpublic@example.test',NULL,NULL,NULL,NULL,NULL,'verified_public_business_email',1,'test');
    CREATE TABLE preview_current(seq INTEGER,supplier_id TEXT,actor TEXT,title TEXT,kind TEXT,state TEXT,details TEXT);
    CREATE TABLE staff_users(id TEXT PRIMARY KEY,email TEXT);`);
  const expected={AllContacts:37,Verified:33,Unverified:2,Restricted:2};
  assert.deepEqual({...sql.prepare(directorySummarySql).get()},expected);
  const result=await procurement(new Request('https://feature-supplier-management.solvanta-logistics.pages.dev/api/procurement?view=Dashboard'),db,admin);
  assert.equal(result.status,200);
  const dashboard=await result.json();
  for(const key of Object.keys(expected)) assert.equal(dashboard.stats[key],expected[key]);
  for(const status of ['Verified','Unverified','Restricted']){
    const list=await (await allContacts(req('status='+status),db,admin)).json();
    assert.equal(list.total,expected[status]);
  }
});



test('Apify provenance combines with status, exports and provider counts',async()=>{
 const {sql,db}=fixture();
 sql.exec(`UPDATE preview_intake SET source='Apify approved source' WHERE email='sales@example.test';
 UPDATE preview_intake SET source='APIFY supplemental' WHERE email='restricted@example.test';`);
 const filtered=await (await allContacts(req('source=apify'),db,admin)).json();
 assert.equal(filtered.total,2);
 assert.equal(filtered.rows.find(r=>r.email==='restricted@example.test').status,'Restricted');
 assert.equal((await (await allContacts(req('source=apify&status=Verified'),db,admin)).json()).total,1);
 assert.equal((await (await allContacts(req('source=apify&format=providers'),db,admin)).json()).stats.total,2);
 assert.equal((await (await allContacts(req('source=apify&format=txt'),db,admin)).text()).trim().split('\n').length,2);
 assert.equal((await allContacts(req('source=other'),db,admin)).status,400);
});
test('DNS and format review flags are independent from directory status',async()=>{
 const {sql,db}=fixture();
 sql.exec(`INSERT INTO preview_email_domain_checks VALUES ('example.test','mx_present','2027-01-01'),('dead.test','nxdomain','2027-01-01');
 INSERT INTO preview_intake VALUES ('bad..name@example.test',NULL,NULL,NULL,NULL,NULL,'review_hold',1,'test'),('sales@dead.test',NULL,NULL,NULL,NULL,NULL,'unverified_not_checked',0,'test');`);
 const risk=await (await allContacts(req('verificationCheck=risk'),db,admin)).json();
 assert.equal(risk.total,2);
 assert.equal(risk.rows.find(x=>x.email==='sales@dead.test').dns_status,'Domain does not exist');
 assert.equal(risk.rows.find(x=>x.email==='bad..name@example.test').format_review,'Review required');
 assert.equal(risk.rows.find(x=>x.email==='sales@dead.test').status,'Unverified');
 assert.equal((await (await allContacts(req('verificationCheck=format_review'),db,admin)).json()).total,1);
 assert.equal((await (await allContacts(req('verificationCheck=route'),db,admin)).json()).total,36);
 assert.equal((await allContacts(req('verificationCheck=invalid'),db,admin)).status,400);
});


test('literal prefixes and domain-label suffixes work together across all sources',async()=>{
 const {sql,db}=fixture();
 const add=sql.prepare("INSERT INTO preview_intake VALUES(?, 'Fixture', NULL, NULL, NULL, NULL, 'unverified_not_checked', 0, 'Apify test')");
 for(const email of ['sales@factory.cn','INFO@company.de','sales@school.edu','info@charity.org','sales2@factory.cn','sales@factory.cn.example','info@company.deceptive','contact@firm.co.uk','sales_@factory.cn','sales@branch.factory.co.uk'])add.run(email);
 sql.exec("INSERT INTO suppliers VALUES ('additional','General only','China','Parts','sales@other.cn')");
 const results=async params=>await (await allContacts(req(new URLSearchParams(params).toString()),db,admin)).json();
 const valid=await results({emailPrefix:'SALES@, info@',domainSuffix:'.cn, .de, .edu, .org'});
 assert.equal(valid.total,5);
 assert.deepEqual(valid.rows.map(r=>r.email).sort(),['info@charity.org','info@company.de','sales@factory.cn','sales@other.cn','sales@school.edu']);
 assert.equal((await results({emailPrefix:'sales@',domainSuffix:'.cn',source:'apify'})).total,1);
 assert.equal((await results({emailPrefix:'sales_@',domainSuffix:'cn'})).total,1);
 assert.equal((await results({domainSuffix:'.co.uk'})).total,2);
 assert.equal((await results({domainSuffix:'.de',format:'providers'})).stats.total,1);
 const txt=await allContacts(req('emailPrefix=info%40&domainSuffix=.org&format=txt'),db,admin);
 assert.equal(await txt.text(),'info@charity.org\n');
 const csv=await allContacts(req('emailPrefix=sales%40&domainSuffix=.cn&format=csv'),db,admin);
 assert.equal((await csv.text()).trim().split('\r\n').length,3);
 assert.equal((await allContacts(req('domainSuffix=.bad..suffix'),db,admin)).status,400);
 assert.equal((await allContacts(req('emailPrefix=a%40b'),db,admin)).status,400);
});


test('email keyword matches the same term in both parts by default; supports either or one part',async()=>{
 const {sql,db}=fixture();
 const add=sql.prepare("INSERT INTO preview_intake VALUES(?, 'Machine business', NULL, NULL, NULL, NULL, 'unverified_not_checked', 0, 'Apify test')");
 for(const email of ['machine-sales@cnmachine.cn','MACHINE@MACHINE.DE','sales@machine.cn','machine@factory.cn','motor@machine.cn','machine@motor.cn','motor@motor.cn','info@other.cn'])add.run(email);
 sql.exec("INSERT INTO suppliers VALUES ('additional','Machine business','China','Parts','machine@machine.org')");
 const results=async params=>await (await allContacts(req(new URLSearchParams(params).toString()),db,admin)).json();
 const both=await results({emailKeyword:'MACHINE'});
 assert.equal(both.total,3);
 assert.deepEqual(both.rows.map(r=>r.email).sort(),['machine-sales@cnmachine.cn','machine@machine.de','machine@machine.org']);
 assert.equal((await results({emailKeyword:'machine',keywordMode:'either'})).total,7);
 assert.equal((await results({emailKeyword:'machine',keywordMode:'local'})).total,5);
 assert.equal((await results({emailKeyword:'machine',keywordMode:'domain'})).total,5);
 assert.equal((await results({emailKeyword:'machine,motor'})).total,4);
 assert.equal((await results({emailKeyword:'machine',source:'apify',domainSuffix:'.cn',emailPrefix:'machine'})).total,1);
 assert.equal((await results({emailKeyword:'machine',format:'providers'})).stats.total,3);
 assert.equal(await (await allContacts(req('emailKeyword=machine&keywordMode=both&domainSuffix=.de&format=txt'),db,admin)).text(),'machine@machine.de\n');
 assert.equal((await allContacts(req('emailKeyword=machine&keywordMode=invalid'),db,admin)).status,400);
 assert.equal((await allContacts(req('emailKeyword=%40'),db,admin)).status,400);
 assert.equal((await results({emailKeyword:"' OR 1=1 --"})).total,0);
});

test('exclusions combine with inclusion and use identical count, provider facet and export filters',async()=>{
 const {sql,db}=fixture();
 const add=sql.prepare("INSERT INTO preview_intake VALUES(?, 'Fixture', NULL, NULL, NULL, NULL, 'unverified_not_checked', 0, 'Apify test')");
 for(const email of ['sales@machine.cn','machine@factory.cn','machine@machine.cn','info@factory.cn','contact@factory.cn','contact@charity.org','contact@school.edu','contact@factory.de','contact@factory.cn.example','contact@factory.organic','SUPPORT@factory.cn'])add.run(email);
 const results=async params=>await (await allContacts(req(new URLSearchParams(params).toString()),db,admin)).json();
 const base={source:'apify'};
 assert.equal((await results({...base,excludeEmailKeyword:'MACHINE'})).total,8);
 assert.equal((await results({...base,excludeEmailKeyword:'machine',excludeKeywordMode:'both'})).total,10);
 assert.equal((await results({...base,excludeEmailKeyword:'machine',excludeKeywordMode:'local'})).total,9);
 const combined={...base,excludeEmailKeyword:'machine',excludeEmailPrefix:'INFO@, support@',excludeDomainSuffix:'.edu, .org'};
 const data=await results(combined);
 assert.equal(data.total,4);
 assert.deepEqual(data.rows.map(r=>r.email).sort(),['contact@factory.cn','contact@factory.cn.example','contact@factory.de','contact@factory.organic']);
 assert.equal((await results({...combined,format:'providers'})).stats.total,4);
 assert.equal((await results({...combined,domainSuffix:'.cn'})).total,1);
 assert.equal((await results({...combined,emailPrefix:'sales@'})).total,0);
 const query=new URLSearchParams(combined).toString();
 const txt=await allContacts(req(query+'&format=txt'),db,admin);
 assert.deepEqual((await txt.text()).trim().split('\n').sort(),data.rows.map(r=>r.email).sort());
 const csv=await allContacts(req(query+'&format=csv'),db,admin);
 assert.equal((await csv.text()).trim().split('\r\n').length,data.total+1);
 assert.equal((await allContacts(req('excludeKeywordMode=invalid'),db,admin)).status,400);
 assert.equal((await allContacts(req('excludeDomainSuffix=.bad..suffix'),db,admin)).status,400);
 assert.equal((await allContacts(req('excludeEmailPrefix=a%40b'),db,admin)).status,400);
 assert.equal((await results({...base,excludeEmailKeyword:"' OR 1=1 --"})).total,11);
 assert.equal((await results(base)).total,11);
});

test('batched CSV/TXT exports use nonoverlapping normalized ranges and identical filtered counts',async()=>{
 const {sql,db}=fixture();
 sql.exec("CREATE INDEX idx_export_fixture ON preview_intake(lower(trim(email)))");
 sql.exec("WITH RECURSIVE n(x) AS (VALUES(1) UNION ALL SELECT x+1 FROM n WHERE x<20001) INSERT INTO preview_intake SELECT printf('test%05d@factory.cn',x), 'Fixture', 'China', NULL, NULL, NULL, 'unknown', 0, 'Apify test' FROM n");
 sql.exec("INSERT INTO suppliers VALUES ('before','Before','China','Parts','!before@factory.cn'), ('after','After','China','Parts','zzzz@factory.cn')");
 const params=new URLSearchParams({domainSuffix:'.cn',excludeEmailPrefix:'test00001',excludeEmailKeyword:'test00002'});
 const expected=(await (await allContacts(req(params.toString()),db,admin)).json()).total;
 assert.equal(expected,20001);
 let previousEmails;
 for(const format of ['txt','csv']){
  const emails=[];let cursor='',complete=false,reported=0,headers=0;
  do{
   const response=await allContacts(req(new URLSearchParams({...Object.fromEntries(params),format,batch:'1',cursor}).toString()),db,admin);
   assert.equal(response.status,200);
   reported+=Number(response.headers.get('X-Export-Count'));
   complete=response.headers.get('X-Export-Complete')==='1';
   if(!complete){const next=decodeURIComponent(response.headers.get('X-Export-Cursor'));assert.ok(next>cursor);cursor=next;}
   const lines=(await response.text()).split(format==='csv'?'\r\n':'\n').filter(Boolean);
   if(format==='csv'&&lines[0]?.startsWith('"Email"')){headers++;lines.shift();}
   for(const line of lines)emails.push(format==='csv'?line.match(/^"([^"]+)"/)[1]:line);
  }while(!complete);
  assert.equal(reported,expected);assert.equal(emails.length,expected);assert.equal(new Set(emails).size,expected);
  assert.equal(emails[0],'!before@factory.cn');assert.equal(emails.at(-1),'zzzz@factory.cn');
  if(format==='csv'){assert.equal(headers,1);assert.deepEqual(emails,previousEmails);}
  previousEmails=emails;
 }
 assert.equal((await allContacts(req(params.toString()+'&format=txt'),db,admin)).status,413);
});

test('export detects an outdated matching count and literal cursor metacharacters',async()=>{
 const {sql,db}=fixture();
 assert.equal((await allContacts(req('format=csv&expectedTotal=34'),db,admin)).status,409);
 assert.equal((await allContacts(req('format=txt&expectedTotal=35'),db,admin)).status,200);
 const r=await allContacts(req(new URLSearchParams({format:'txt',batch:'1',cursor:"$&@example.test"}).toString()),db,admin);
 assert.equal(r.status,200);assert.equal(Number(r.headers.get('X-Export-Count')),35);
});

test('small CSV and TXT downloads are randomized independently of table sorting',async()=>{
 const {db}=fixture();
 const expected=(await (await allContacts(req(),db,admin)).json()).total;
 for(const format of ['txt','csv']){
  const exports=[];
  for(let i=0;i<2;i++){
   const response=await allContacts(req('format='+format+'&sort=email-asc'),db,admin);
   const lines=(await response.text()).split(format==='csv'?'\r\n':'\n').filter(Boolean);
   if(format==='csv')lines.shift();
   const emails=lines.map(line=>format==='csv'?line.match(/^"([^"]+)"/)[1]:line);
   assert.equal(emails.length,expected);assert.equal(new Set(emails).size,expected);
   assert.notDeepEqual(emails,[...emails].sort()); exports.push(emails);
  }
  assert.deepEqual([...exports[0]].sort(),[...exports[1]].sort());
  assert.notDeepEqual(exports[0],exports[1]);
 }
});

test('record batches preserve CSV multiline data and TXT records for cross-batch shuffle',async()=>{
 const {sql,db}=fixture();
 sql.prepare("UPDATE preview_intake SET company=? WHERE lower(trim(email))=?").run('Company, "quoted"\nSecond line','separate@example.test');
 const response=await allContacts(req('format=csv&batch=1&records=1'),db,admin);
 const data=await response.json();
 assert.equal(data.records.length,Number(response.headers.get('X-Export-Count')));
 assert.ok(data.header.startsWith('\uFEFF"Email"'));
 assert.ok(data.records.some(r=>r.includes('Company, ""quoted""\nSecond line')));
 const next=decodeURIComponent(response.headers.get('X-Export-Cursor'));
 const final=await allContacts(req(new URLSearchParams({format:'csv',batch:'1',records:'1',cursor:next}).toString()),db,admin);
 assert.equal((await final.json()).header,'');
 const txt=await (await allContacts(req('format=txt&batch=1&records=1'),db,admin)).json();
 assert.equal(txt.header,'');assert.ok(txt.records.every(r=>r.endsWith('\n')));
});

test('adaptive TXT batches preserve the same filtered unique emails as CSV even when batch sizes change',async()=>{
 const {sql,db}=fixture();
 sql.exec("CREATE INDEX idx_export_fixture ON preview_intake(lower(trim(email)))");
 sql.exec("WITH RECURSIVE n(x) AS (VALUES(1) UNION ALL SELECT x+1 FROM n WHERE x<3300) INSERT INTO preview_intake SELECT printf('test%05d@factory.cn',x),'Fixture','China',NULL,NULL,NULL,'unknown',0,'Apify test' FROM n");
 const parameters={domainSuffix:'.cn',excludeEmailPrefix:'test00001',status:'Unverified',source:'apify'};
 const expected=(await (await allContacts(req(new URLSearchParams(parameters).toString()),db,admin)).json()).total;
 let previous;
 for(const format of ['txt','csv']){
  const emails=[];let cursor='',complete=false,i=0;
  do{
   const batchSize=[1000,1250,2000][i++%3];
   const r=await allContacts(req(new URLSearchParams({...parameters,format,batch:'1',records:'1',cursor,batchSize:String(batchSize)}).toString()),db,admin);
   assert.equal(r.status,200);
   const data=await r.json();
   assert.equal(data.records.length,Number(r.headers.get('X-Export-Count')));
   emails.push(...data.records.map(record=>format==='txt'?record.trim():record.match(/^"([^"]+)"/)[1]));
   complete=r.headers.get('X-Export-Complete')==='1';
   if(!complete)cursor=decodeURIComponent(r.headers.get('X-Export-Cursor'));
  }while(!complete);
  assert.equal(emails.length,expected);assert.equal(new Set(emails).size,expected);
  if(previous)assert.deepEqual(emails,previous);previous=emails;
 }
 for(const batchSize of ['999','10001','1.5','invalid'])assert.equal((await allContacts(req('format=txt&batch=1&batchSize='+batchSize),db,admin)).status,400);
 // Metadata filters must use the full contact winner, not the lightweight CTE.
 const r=await allContacts(req('format=txt&batch=1&records=1&company=Fixture&batchSize=1000'),db,admin);
 assert.equal(r.status,200);assert.ok((await r.json()).records.every(e=>e.includes('@factory.cn')));
});

test('filter matrix: all individual modes and pairwise groups match reference SQL, pagination, facets and TXT',async()=>{
 const {sql,db}=fixture();
 sql.exec("CREATE INDEX idx_matrix_email ON preview_intake(lower(trim(email)))");
 const add=sql.prepare("INSERT INTO preview_intake VALUES(?, ?, ?, NULL, ?, NULL, ?, ?, ?)");
 const domains=['machine.cn','factory.de','gmail.com','outlook.com','school.edu','charity.org','dead.test','unknown.test','retry.test','fallback.test'];
 const prefixes=['sales','machine','info','support','alpha','zeta','bad..name','contact'];
 const statuses=['mx_present','mx_present','mx_present','mx_present','pending','null_mx','nxdomain','unknown','retry','implicit_mx'];
 const dns=sql.prepare('INSERT INTO preview_email_domain_checks VALUES(?,?,?)');
 for(let i=0;i<domains.length;i++){
  dns.run(domains[i],statuses[i],'2027-01-01');
  for(let j=0;j<prefixes.length;j++)add.run(prefixes[j]+'@'+domains[i],i%2?'Factory':'Machine Works',i%2?'Japan':'China',j%2?'Manager':'CEO',j%3?'unknown':'verified_business_domain',j%5===0?1:0,j%2?'Apify test':'{"product_match":"Motors"}');
 }
 const groups=[
  [{q:'machine'}],[{status:'Verified'},{status:'Unverified'},{status:'Restricted'}],[{source:'apify'}],
  ['risk','format_review','route','pending','unknown'].map(verificationCheck=>({verificationCheck})),
  [{emailPrefix:'sales@, info@'}],[{domainSuffix:'.cn,.de'}],
  ['both','either','local','domain'].map(keywordMode=>({emailKeyword:'machine',keywordMode})),
  ['both','either','local','domain'].map(excludeKeywordMode=>({excludeEmailKeyword:'machine',excludeKeywordMode})),
  [{excludeEmailPrefix:'info@'}],[{excludeDomainSuffix:'.edu,.org'}],[{country:'China'}],[{category:'Motors'}],
  [{company:'Factory'}],[{title:'CEO'}],[{provider:'gmail'}],[{includeProviders:JSON.stringify(['brand:gmail','domain:machine.cn'])},{includeProviders:JSON.stringify(['known:all'])},{includeProviders:JSON.stringify(['others'])},{includeProviders:JSON.stringify(['match:machine'])}],
  [{excludeProviders:'gmail,outlook'}],[{excludeDomains:'machine.cn,dead.test'}]
 ];
 const cases=[{},...groups.flat()];
 for(let i=0;i<groups.length;i++)for(let j=i+1;j<groups.length;j++)cases.push({...groups[i][0],...groups[j][0]});
 cases.push({emailKeyword:'machine',keywordMode:'either',emailPrefix:'sales@',domainSuffix:'.cn',source:'apify',excludeEmailKeyword:'support',excludeDomainSuffix:'.org',status:'Unverified'},{emailKeyword:'machine',keywordMode:'either',excludeEmailKeyword:'machine',excludeKeywordMode:'both',includeProviders:JSON.stringify(['others']),status:'Restricted'});
 let checks=0;
 for(const params of cases){
  const p=new URLSearchParams(params),f=filters(p);
  const order='email ASC';
  const expected=sql.prepare(classifiedSql+' SELECT email FROM classified'+f.where+' ORDER BY '+order).all(...f.args).map(x=>x.email);
  const page=await (await allContacts(req(p.toString()),db,admin)).json();
  assert.equal(page.total,expected.length,JSON.stringify(params));
  assert.deepEqual(page.rows.map(r=>r.email),expected.slice(0,25),JSON.stringify(params));
  const txt=await allContacts(req(new URLSearchParams({...params,format:'txt'}).toString()),db,admin);
  const actual=(await txt.text()).trim().split('\n').filter(Boolean).sort();
  assert.deepEqual(actual,[...expected].sort(),JSON.stringify(params));
  const csv=await allContacts(req(new URLSearchParams({...params,format:'csv'}).toString()),db,admin);
  assert.equal(csv.status,200,JSON.stringify(params));
  const csvRows=(await csv.text()).trim().split('\r\n').slice(1).map(line=>line.match(/^"([^"]+)"/)?.[1]).sort();
  assert.deepEqual(csvRows,[...expected].sort(),JSON.stringify(params));
  const fp=new URLSearchParams({...params,format:'providers'});fp.delete('includeProviders');fp.delete('provider');const ff=filters(fp);
  const expectedFacet=sql.prepare(classifiedSql+' SELECT count(*) n FROM classified'+ff.where).get(...ff.args).n;
  const facet=await (await allContacts(req(fp.toString()),db,admin)).json();assert.equal(facet.stats.total,expectedFacet,JSON.stringify(params));
  checks++;
 }
 for(const sort of ['email-asc','email-desc','provider-asc','provider-desc']){
  const params={excludeEmailPrefix:'support@',sort};
  const f=filters(new URLSearchParams(params));
  const order={'email-asc':'email ASC','email-desc':'email DESC','provider-asc':'provider COLLATE NOCASE ASC,domain COLLATE NOCASE ASC,email ASC','provider-desc':'provider COLLATE NOCASE DESC,domain COLLATE NOCASE DESC,email ASC'}[sort];
  const expected=sql.prepare(classifiedSql+' SELECT email FROM classified'+f.where+' ORDER BY '+order).all(...f.args).map(r=>r.email);
  for(let page=1;page<=Math.ceil(expected.length/25);page++){
   const actual=await (await allContacts(req(new URLSearchParams({...params,page:String(page)}).toString()),db,admin)).json();
   assert.equal(actual.total,expected.length);assert.deepEqual(actual.rows.map(x=>x.email),expected.slice((page-1)*25,page*25));
  }
 }
 console.log('Filter matrix: '+checks+' cases, plus four sort/pagination sweeps');
});
