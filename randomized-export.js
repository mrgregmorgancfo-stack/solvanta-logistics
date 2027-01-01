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

// Retries are performed BEFORE a batch reaches the shuffle writer. A failed
// request never advances the cursor or appends any records; reduced batch sizes
// use the same exclusive lower bound, so ranges remain nonoverlapping.
export function createExportBatchFetcher({url,fetchImpl=fetch,sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms)),onRetry=()=>{},maxAttempts=7}){
 let batchSize=10000;
 const retryable=new Set([408,429,500,502,503,504,520,521,522,523,524]);
 return async cursor=>{
  for(let attempt=1;attempt<=maxAttempts;attempt++){
   const request=new URL(url);
   request.searchParams.set('cursor',cursor);
   request.searchParams.set('batchSize',String(batchSize));
   let response,lastError;
   try{response=await fetchImpl(request,{cache:'no-store'});}
   catch(error){if(error.name==='AbortError')throw error;lastError=error;}
   if(response?.ok){
    try{
     const data=await response.json();
     const count=response.headers.get('X-Export-Count'),complete=response.headers.get('X-Export-Complete');
     if(count===null||!['0','1'].includes(complete))throw Error('Invalid export batch headers.');
     return {...data,count:Number(count),complete:complete==='1',next:decodeURIComponent(response.headers.get('X-Export-Cursor')||'')};
    }catch(error){lastError=error;}
   }else if(response&&!retryable.has(response.status)){
    if(response.status===401||response.status===403)throw Error('Administrator session expired or access denied. Sign in and retry.');
    let detail='';try{const body=await response.json();if(typeof body.error==='string')detail=': '+body.error;}catch{}
    throw Error('Export batch failed (HTTP '+response.status+')'+detail);
   }
   const reason=response&&!response.ok?'HTTP '+response.status:(lastError?.message||'network interruption');
   if(attempt===maxAttempts)throw Error('Export batch still unavailable after '+maxAttempts+' attempts ('+reason+'). Please try again.');
   if(attempt>=2)batchSize=Math.max(1000,Math.floor(batchSize/2));
   const retryAfter=response?.headers.get('Retry-After');
   const serverDelay=retryAfter?(Number.isFinite(Number(retryAfter))?Number(retryAfter)*1000:Date.parse(retryAfter)-Date.now()):0;
   const delay=Math.min(60000,Math.max(1000*2**(attempt-1),Number.isFinite(serverDelay)?serverDelay:0));
   onRetry({attempt,maxAttempts,reason,batchSize,delay});
   await sleep(delay);
  }
 };
}

