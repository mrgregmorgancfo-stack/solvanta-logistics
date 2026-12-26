import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {webcrypto} from 'node:crypto';
Object.defineProperty(globalThis,'crypto',{value:webcrypto,configurable:true});
const {verifyAccess}=await import('data:text/javascript;base64,'+Buffer.from(await readFile(new URL('../workers/supplier-mcp/access-auth.js',import.meta.url))).toString('base64'));
const pair=await crypto.subtle.generateKey({name:'RSASSA-PKCS1-v1_5',modulusLength:2048,publicExponent:new Uint8Array([1,0,1]),hash:'SHA-256'},true,['sign','verify']);
const jwk={...await crypto.subtle.exportKey('jwk',pair.publicKey),kid:'test'};
const now=1800000000;
const claims={iss:'https://sparkling-frog-59b8.cloudflareaccess.com',aud:['a6d5baf08c7ad1fc4d0057ca7bf0cd8a4a5008f9e3974242411e59f7e4d317df'],exp:now+60,iat:now,sub:'subject',email:'info@solvantalogistics.com'};
const enc=x=>Buffer.from(JSON.stringify(x)).toString('base64url');
async function req(overrides={},tamper=false){const body=enc({alg:'RS256',kid:'test'})+'.'+enc({...claims,...overrides});const sig=Buffer.from(await crypto.subtle.sign('RSASSA-PKCS1-v1_5',pair.privateKey,new TextEncoder().encode(body))).toString('base64url');return new Request('https://mcp.solvantalogistics.com/mcp',{headers:{'Cf-Access-Jwt-Assertion':body+'.'+(tamper?'AAAA':sig)}})}
const transport=async()=>Response.json({keys:[jwk]});
const db={prepare:()=>({bind:()=>({first:async()=>({id:'admin',role:'admin'})})})};
test('signed administrator assertion accepted',async()=>assert.equal((await verifyAccess(await req(),db,transport,now)).id,'admin'));
test('invalid assertions fail closed',async()=>{for(const o of [{exp:now},{aud:['other']},{iss:'https://other.example'},{email:'other@example.com'},{nbf:now+1},{iat:now+60}])assert.equal(await verifyAccess(await req(o),db,transport,now),null);assert.equal(await verifyAccess(await req({},true),db,transport,now),null);assert.equal(await verifyAccess(new Request('https://mcp.solvantalogistics.com'),db,transport,now),null)});
test('disabled administrator or key fetch failure denied',async()=>{assert.equal(await verifyAccess(await req(),{prepare:()=>({bind:()=>({first:async()=>null})})},transport,now),null);assert.equal(await verifyAccess(await req(),db,async()=>{throw Error()},now),null)});
