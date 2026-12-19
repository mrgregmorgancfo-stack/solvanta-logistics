import {DatabaseSync} from "node:sqlite";
import {readFileSync} from "node:fs";
export function database(){
 const raw=new DatabaseSync(":memory:");
 raw.exec(readFileSync(new URL("../schema.sql",import.meta.url),"utf8"));
 function wrap(sql,params=[]){
  const get=()=>raw.prepare(sql);
  return {
    bind(...args){return wrap(sql,args)},
    async first(){return get().get(...params)||null},
    async all(){return {results:get().all(...params)}},
    async run(){const result=get().run(...params);return {meta:{changes:Number(result.changes)}}}
  };
 }
 const DB={prepare:sql=>wrap(sql),async batch(statements){
  raw.exec("BEGIN");try{const results=[];for(const stmt of statements)results.push(await stmt.run());raw.exec("COMMIT");return results;}catch(e){raw.exec("ROLLBACK");throw e;}
 }};
 return {raw,DB};
}
export function request(path,body,cookie="",ip="203.0.113.5",method){
 const headers={"CF-Connecting-IP":ip,"Origin":"https://example.test",...(body!==undefined?{"Content-Type":"application/json"}:{})};
 if(cookie)headers.Cookie=cookie;
 return new Request("https://example.test"+path,{method:method||(body!==undefined?"POST":"GET"),headers,body:body!==undefined?JSON.stringify(body):undefined});
}
export function sessionCookie(response){return (response.headers.getSetCookie()[0]||"").split(";")[0];}
export const testKey=()=>Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64");
export async function totp(secret,time=Date.now()){
 const chars="ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
 let bits=0,value=0;const bytes=[];
 for(const c of secret){value=(value<<5)|chars.indexOf(c);bits+=5;if(bits>=8){bytes.push((value>>>(bits-8))&255);bits-=8;}}
 const key=await crypto.subtle.importKey("raw",new Uint8Array(bytes),{name:"HMAC",hash:"SHA-1"},false,["sign"]);
 const counter=new ArrayBuffer(8);new DataView(counter).setBigUint64(0,BigInt(Math.floor(time/30000)));
 const hmac=new Uint8Array(await crypto.subtle.sign("HMAC",key,counter)),offset=hmac[hmac.length-1]&15;
 const num=((hmac[offset]&127)<<24)|(hmac[offset+1]<<16)|(hmac[offset+2]<<8)|hmac[offset+3];
 return String(num%1000000).padStart(6,"0");
}
