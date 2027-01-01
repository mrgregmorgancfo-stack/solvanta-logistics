// Standalone whole-file shuffle stress test using disk-backed temporary buckets.
import assert from 'node:assert/strict';
import {mkdtemp,open,readFile,unlink,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {writeRandomizedExport} from '../randomized-export.js';
const expected=Number(process.argv[2]||3302549);
for(const format of ['txt','csv']){
 const root=await mkdtemp(join(tmpdir(),'solvanta-shuffle-test-'));
 const seen=new Uint8Array(expected);let count=0,firstFar=false,firstNear=false,headerCount=0;
 const directory={
  async getFileHandle(name){const path=join(root,name);return {
   async createWritable(){const file=await open(path,'w');return {write:s=>file.writeFile(s),close:()=>file.close(),abort:()=>file.close()};},
   async getFile(){return {text:()=>readFile(path,'utf8')};}
  };},
  async removeEntry(name){await unlink(join(root,name));}
 };
 try{
  const result=await writeRandomizedExport({directory,expected,writer:{async write(s){
   if(s.startsWith('\uFEFF"Email"')){headerCount++;return;}
   const pattern=format==='txt'?/^email(\d+)@factory\.test$/gm:/^"email(\d+)@factory\.test",/gm;
   for(const m of s.matchAll(pattern)){
    const i=Number(m[1]);assert.ok(i>=0&&i<expected);assert.equal(seen[i],0,'duplicate address');seen[i]=1;
    if(count<1000){if(i<expected/10)firstNear=true;if(i>expected*0.9)firstFar=true;}
    count++;
   }
  }},fetchBatch:async cursor=>{
   const from=Number(cursor||0),end=Math.min(from+10000,expected);
   const records=Array.from({length:end-from},(_,j)=>{
    const email='email'+String(from+j).padStart(7,'0')+'@factory.test';
    return format==='txt'?email+'\n':'"'+email+'","factory.test","Synthetic company","Contact","Manager","China","Motors","","Unverified","archive"\r\n';
   });
   return {records,header:from===0&&format==='csv'?'\uFEFF"Email","Domain","Company","Contact","Title","Country","Category","Phone","Status","Source"\r\n':'',count:records.length,complete:end===expected,next:String(end)};
  },onProgress:(phase,n)=>{if(n===expected||n%500000===0)console.log(format,phase,n);}});
  assert.equal(result,expected);assert.equal(count,expected);assert.equal(headerCount,format==='csv'?1:0);assert.ok(firstFar&&firstNear,'early output must mix distant source ranges');
  console.log(JSON.stringify({format,count,duplicates:0,wholeFileMix:true,passed:true}));
 }finally{await rm(root,{recursive:true,force:true});}
}
