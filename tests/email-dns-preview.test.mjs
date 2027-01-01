import test from 'node:test';
import assert from 'node:assert/strict';
import {checkDomain,nextState,validDomain} from '../workers/email-dns-preview/index.js';
const response=(Status,Answer=[])=>new Response(JSON.stringify({Status,Answer}),{headers:{'Content-Type':'application/json'}});
const mx=data=>({type:15,data});
test('checks proper MX, null MX, NXDOMAIN and invalid input without SMTP',async()=>{
 assert.equal((await checkDomain('example.test',()=>response(0,[mx('10 mail.example.test.')]))).status,'mx_present');
 assert.equal((await checkDomain('example.test',()=>response(0,[mx('0 .')]))).status,'null_mx');
 assert.equal((await checkDomain('example.test',()=>response(3))).status,'nxdomain');
 assert.equal((await checkDomain('not@a.test',()=>{throw Error('unexpected query')})).status,'invalid_domain');
 assert.equal(validDomain('-bad.test'),false);assert.equal(validDomain('xn--bcher-kva.example'),true);
});
test('checks A/AAAA fallback and separates indeterminate DNS',async()=>{
 const fetcher=types=>async url=>types[url.searchParams.get('type')]();
 assert.equal((await checkDomain('example.test',fetcher({MX:()=>response(0),A:()=>response(0,[{type:1,data:'192.0.2.1'}])}))).status,'implicit_mx');
 assert.equal((await checkDomain('example.test',fetcher({MX:()=>response(0),A:()=>response(0),AAAA:()=>response(0)}))).status,'no_mail_route');
 assert.equal((await checkDomain('example.test',()=>response(2))).status,'retry');
 assert.equal((await checkDomain('example.test',()=>new Response('',{status:429}))).pause,true);
 assert.equal(nextState({status:'retry',detail:'temp'},3,0).status,'unknown');
 assert.equal(nextState({status:'retry',detail:'temp'},1,0).next,900);
});
