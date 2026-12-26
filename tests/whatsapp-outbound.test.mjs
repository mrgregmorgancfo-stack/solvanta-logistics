import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
const source=await readFile(new URL('../functions/lib/whatsapp-outbound.js',import.meta.url),'utf8');
const {outbound}=await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'));
const id='12345678-1234-1234-1234-123456789012';
function fixture(options={}){
 let calls=0,batches=0;
 const DB={prepare(sql){return {bind(){return {async first(){if(sql.startsWith('SELECT 1 AS authorized'))return options.revokedAtReservation||options.revokedAfterReservation||options.optedOut?null:{authorized:1};if(sql.includes('SELECT id FROM whatsapp_dispatches'))return options.duplicate?{id}:null;if(sql.includes('FROM supplier_contacts'))return {id,phone_e164:'+12025550123',whatsapp:1,do_not_contact:options.blocked?1:0};if(sql.includes('contact_consents'))return {state:options.revoked?'revoked':'granted',peer_id:'12025550123'};return options.closed?null:{id};},async run(){return {meta:{changes:(options.duplicate||options.rateLimited||options.revokedAtReservation||options.optedOut)?0:1}};}}}}},async batch(){batches++;return [{meta:{changes:options.correlationConflict?0:1}},{meta:{changes:options.correlationConflict?0:1}}];}};
 const env={DB,WHATSAPP_OUTBOUND_ENABLED:options.disabled?'false':'true',WHATSAPP_ACCESS_TOKEN:'fixture',WHATSAPP_PHONE_NUMBER_ID:'123',WHATSAPP_GRAPH_VERSION:'v25.0',WHATSAPP_OUTBOUND_ALLOWED_RECIPIENTS:options.missingAllowlist?undefined:options.invalidAllowlist?'+12025550123,*':options.otherRecipient?'+12025550124':'+12025550123'};
 const request=new Request('https://example.com/api/whatsapp/send',{method:'POST',headers:{Origin:options.origin||'https://example.com','Content-Type':'application/json'},body:JSON.stringify({contact_id:id,dispatch_id:id,approved:!options.unapproved,text:'fixture'})});
 return {run:()=>outbound(request,env,{id,role:options.staff?'staff':'admin'},'whatsapp/send',async()=>{calls++;if(options.timeout)throw Error('timeout');return Response.json({messages:[{id:'wamid.fixture'}]});}),counts:()=>[calls,batches]};
}
for(const [option,status] of [['missingAllowlist',503],['invalidAllowlist',503],['otherRecipient',403],['staff',403],['blocked',403],['revoked',403],['closed',403],['duplicate',409],['rateLimited',429],['revokedAtReservation',403],['revokedAfterReservation',403],['optedOut',403],['disabled',503],['unapproved',400],['origin',403]]){
 test('blocks '+option,async()=>{const f=fixture({[option]:option==='origin'?'https://other.example':true});assert.equal((await f.run()).status,status);assert.deepEqual(f.counts(),[0,0]);});
}
test('accepted dispatch persists',async()=>{const f=fixture();assert.equal((await f.run()).status,201);assert.deepEqual(f.counts(),[1,1]);});
test('uncertain provider result never retries',async()=>{const f=fixture({timeout:true});assert.equal((await f.run()).status,502);assert.deepEqual(f.counts(),[1,0]);});

test('opted-out peer cannot receive a new consent grant',async()=>{
 let writes=0;
 const DB={prepare(sql){return {bind(){return {async first(){if(sql.startsWith('SELECT 1 AS permitted'))return null;return {id,phone_e164:'+12025550123',whatsapp:1,do_not_contact:0};}}}}},async batch(){writes++;}};
 const request=new Request('https://example.com/api/whatsapp/consents',{method:'POST',headers:{Origin:'https://example.com','Content-Type':'application/json'},body:JSON.stringify({contact_id:id,state:'granted',evidence:'fixture'})});
 const response=await outbound(request,{DB,WHATSAPP_PHONE_NUMBER_ID:'123'},{id,role:'admin'},'whatsapp/consents');
 assert.equal(response.status,403);assert.equal(writes,0);
});

test('conflicting callback correlation never reports acceptance or retries',async()=>{const f=fixture({correlationConflict:true});assert.equal((await f.run()).status,502);assert.deepEqual(f.counts(),[1,1]);});
