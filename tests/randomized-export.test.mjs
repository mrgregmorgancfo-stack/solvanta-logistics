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
