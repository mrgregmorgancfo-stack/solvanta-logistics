import {test} from 'node:test';
import assert from 'node:assert/strict';
import {shuffleInPlace,writeRandomizedExport} from '../randomized-export.js';

// Deterministic pseudo-random generator for reproducible tests.
function generator(seed){return ()=>{seed=(Math.imul(1664525,seed)+1013904223)>>>0;return seed/4294967296;};}
function temporaryDirectory(){
 const data=new Map();
 return {
  data,
  async getFileHandle(name){data.set(name,'');return {async createWritable(){return {
   async write(chunk){data.set(name,data.get(name)+chunk);},async close(){},async abort(){data.delete(name);}
  };},async getFile(){return {text:async()=>data.get(name)};}};},
  async removeEntry(name){data.delete(name);}
 };
}
test('whole-file randomization mixes records across source batches without duplicates, and preserves CSV header and multiline fields',async()=>{
 const n=24000;
 const records=Array.from({length:n},(_,i)=>`"email${String(i).padStart(5,'0')}@example.test","A company, ""quoted""\nmore"\r\n`);
 const run=async seed=>{
  const directory=temporaryDirectory(),written=[];
  const count=await writeRandomizedExport({directory,writer:{write:async s=>written.push(s)},expected:n,random:generator(seed),fetchBatch:async cursor=>{
   const i=Number(cursor||0),end=Math.min(i+10000,n);
   return {records:records.slice(i,end),header:i===0?'\uFEFF"Email","Company"\r\n':'',count:end-i,complete:end===n,next:String(end)};
  }});
  assert.equal(count,n);assert.equal(directory.data.size,0);
  const result=written.join(''),emails=[...result.matchAll(/"email(\d+)@example\.test"/g)].map(m=>Number(m[1]));
  assert.equal(emails.length,n);assert.equal(new Set(emails).size,n);
  assert.equal(result.match(/"Email","Company"/g).length,1);
  assert.equal(result.match(/A company, ""quoted""\nmore/g).length,n);
  assert.ok(emails.slice(0,100).some(i=>i>=20000));assert.ok(emails.slice(0,100).some(i=>i<10000));
  return emails;
 };
 assert.notDeepEqual(await run(5),await run(37));
});
test('shuffle fails closed if a batch count mismatches, without writing any output',async()=>{
 let wrote=0; const directory=temporaryDirectory();
 await assert.rejects(writeRandomizedExport({directory,writer:{write:async()=>wrote++},expected:3,fetchBatch:async()=>({records:['a\n','b\n'],header:'',count:2,complete:true,next:''})}),/total changed/);
 assert.equal(wrote,0);assert.equal(directory.data.size,0);
});
test('Fisher-Yates retains exactly the original members',()=>{
 const original=Array.from({length:50},(_,i)=>i);
 const result=shuffleInPlace([...original],generator(18));
 assert.notDeepEqual(result,original);assert.deepEqual(result.sort((a,b)=>a-b),original);
});

test('temporary HTTP errors retry the same cursor, shrink batches, and write each record only once',async()=>{
 const {createExportBatchFetcher}=await import('../randomized-export.js');
 const calls=[],retries=[],delays=[],outputs=[];
 const sequence=[
  new Response('{}',{status:503}),
  new Response('{}',{status:503,headers:{'Retry-After':'3'}}),
  Response.json({header:'',records:['a@sample.test\n','b@sample.test\n']},{headers:{'X-Export-Count':'2','X-Export-Complete':'0','X-Export-Cursor':'b%40sample.test'}}),
  new Response('{}',{status:503}),
  Response.json({header:'',records:['c@sample.test\n']},{headers:{'X-Export-Count':'1','X-Export-Complete':'1','X-Export-Cursor':''}})
 ];
 const fetchBatch=createExportBatchFetcher({url:'https://preview.example.test/?batch=1&records=1',fetchImpl:async url=>{calls.push([url.searchParams.get('cursor'),url.searchParams.get('batchSize')]);return sequence.shift();},sleep:async ms=>delays.push(ms),onRetry:r=>retries.push(r)});
 const result=await writeRandomizedExport({directory:temporaryDirectory(),expected:3,writer:{write:async s=>outputs.push(s)},fetchBatch,random:generator(5)});
 assert.equal(result,3);assert.deepEqual(outputs.join('').trim().split('\n').sort(),['a@sample.test','b@sample.test','c@sample.test']);
 assert.deepEqual(calls,[['','10000'],['','10000'],['','5000'],['b@sample.test','5000'],['b@sample.test','5000']]);
 assert.equal(retries.length,3);assert.ok(delays[1]>=3000);
});
test('non-retryable authorization and invalid-address responses fail immediately',async()=>{
 const {createExportBatchFetcher}=await import('../randomized-export.js');
 for(const status of [401,403,422]){
  let calls=0;
  const fetchBatch=createExportBatchFetcher({url:'https://preview.example.test/',fetchImpl:async()=>{calls++;return Response.json({error:'Invalid address'},{status});},sleep:async()=>assert.fail('must not retry')});
  await assert.rejects(fetchBatch(''),status===422?/422/:/session expired/);assert.equal(calls,1);
 }
});
test('persistent errors are bounded and network interruption retries safely',async()=>{
 const {createExportBatchFetcher}=await import('../randomized-export.js');
 let calls=0;
 const fetchBatch=createExportBatchFetcher({url:'https://preview.example.test/',fetchImpl:async()=>{calls++;if(calls===1)throw TypeError('network unavailable');return new Response('{}',{status:503});},sleep:async()=>{},maxAttempts:4});
 await assert.rejects(fetchBatch(''),/after 4 attempts/);assert.equal(calls,4);
});
