// Random permutation with bounded memory. Every record independently chooses a
// temporary local bucket; independently shuffling each bucket and concatenating
// them creates a whole-file random permutation, not alphabetical blocks.
export function shuffleInPlace(items,random=Math.random){
 for(let i=items.length-1;i>0;i--){const j=Math.floor(random()*(i+1));[items[i],items[j]]=[items[j],items[i]];}
 return items;
}
export async function writeRandomizedExport({directory,writer,expected,fetchBatch,onProgress=()=>{},random=Math.random}){
 const bucketCount=Math.min(64,Math.max(2,Math.ceil(expected/50000)));
 const files=[],streams=[];
 let read=0,written=0,cursor='',complete=false,header='';
 const visited=new Set(['']);
 try{
  // OPFS is private to this site, on the user's device. Never upload shuffle files.
  for(let i=0;i<bucketCount;i++){
   const file=await directory.getFileHandle('bucket-'+i,{create:true});
   files.push(file);streams.push(await file.createWritable());
  }
  do{
   const batch=await fetchBatch(cursor);
   if(!batch||!Array.isArray(batch.records)||!Number.isSafeInteger(batch.count)||batch.count!==batch.records.length||
     typeof batch.complete!=='boolean'||typeof batch.header!=='string'||(cursor!==''&&batch.header!=='')||
     (!batch.complete&&(typeof batch.next!=='string'||!batch.next||visited.has(batch.next))))throw Error('Invalid export batch.');
   if(read+batch.count>expected)throw Error('Directory count changed during export. Apply filters and retry.');
   if(cursor==='')header=batch.header;
   const parts=Array.from({length:bucketCount},()=>[]);
   for(const record of batch.records){
    if(typeof record!=='string'||!record.endsWith('\n'))throw Error('Invalid export record.');
    parts[Math.floor(random()*bucketCount)].push(JSON.stringify(record)+'\n');
   }
   await Promise.all(parts.map((part,i)=>part.length?streams[i].write(part.join('')):Promise.resolve()));
   read+=batch.count;complete=batch.complete;
   if(!complete){cursor=batch.next;visited.add(cursor);}
   onProgress('collect',read,expected);
  }while(!complete);
  if(read!==expected)throw Error('The exported total changed. Apply filters and retry.');
  await Promise.all(streams.map(stream=>stream.close()));streams.length=0;
  if(header)await writer.write(header);
  // Each bucket contains addresses sampled from ALL database ranges. A fresh
  // shuffle of the complete bucket avoids memory use proportional to all emails.
  for(let i=0;i<files.length;i++){
   const text=await (await files[i].getFile()).text();
   if(!text)continue;
   const records=text.split('\n');if(records.pop()!=='')throw Error('Temporary export file is incomplete.');
   shuffleInPlace(records,random);
   // Write bounded subchunks. JSON escaping preserves CSV metadata newlines.
   for(let start=0;start<records.length;start+=1000){
    const part=records.slice(start,start+1000);
    await writer.write(part.map(record=>JSON.parse(record)).join(''));
    written+=part.length;
   }
   onProgress('write',written,expected);
   await directory.removeEntry('bucket-'+i);
  }
  if(written!==expected)throw Error('Randomized export count does not match.');
  return written;
 }finally{
  await Promise.allSettled(streams.map(stream=>stream.abort()));
 }
}
