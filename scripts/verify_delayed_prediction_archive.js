'use strict';
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const assert=require('node:assert/strict');
const {webcrypto,createHash}=require('node:crypto');
const {gunzipSync}=require('node:zlib');
const root=process.argv[2]||'.';
const dir=path.join(root,'data_delayed_prediction_archive');
const html=fs.readFileSync(path.join(root,'public/delayed-prediction-dashboard.html'),'utf8');
const script=html.match(/<script>([\s\S]*?)<\/script>/)[1];
const dates=fs.readdirSync(dir).filter(d=>/^20\d{6}$/.test(d)).sort();
assert.ok(dates.length,'No archived dates');
async function verify(date,source='original'){
 const pinned=source==='pinned';
 const base=path.join(dir,date);
 const compressed=fs.readFileSync(path.join(base,pinned?'pinned-replay.tar.gz':'research.tar.gz'));
 const expected=fs.readFileSync(path.join(base,pinned?'pinned-replay-sha256.txt':'sha256.txt'),'utf8').trim().split(/\s+/)[0];
 assert.equal(createHash('sha256').update(compressed).digest('hex'),expected);
 const elements=new Map();
 function element(id=''){return {value:id==='date'?date.slice(0,4)+'-'+date.slice(4,6)+'-'+date.slice(6):id==='version'?'V1':'',textContent:'',children:[],hidden:false,replaceChildren(){this.children=[]},append(...xs){this.children.push(...xs)},scrollIntoView(){}}}
 const document={getElementById(id){if(!elements.has(id))elements.set(id,element(id));return elements.get(id)},createElement(){return element()}};
 const context=vm.createContext({document,TextDecoder,URLSearchParams,location:{search:'?date='+date+'&source='+source},crypto:webcrypto,Blob,Response,DecompressionStream,fetch:async url=>new Response(fs.readFileSync(path.join(base,url.split('/').at(-1))))});
 // Replace only final auto-start with an awaitable promise, retaining actual page code.
 assert.match(script,/\nload\(\);\s*$/);
 const result=vm.runInContext(script.replace(/\nload\(\);\s*$/,'\nload();'),context);
 await result;
 assert.equal(document.getElementById('status').textContent,'SHA256 與研究標記驗證通過',date+': '+document.getElementById('status').textContent);
 const counts=vm.runInContext('({V1:bundle.V1.length,V2:bundle.V2.length,risk:bundle.environment.metrics.market_risk_score})',context);
 assert.equal(document.getElementById('rows').children.length,counts.V1);
 document.getElementById('version').value='V2';document.getElementById('version').onchange();
 assert.equal(document.getElementById('rows').children.length,counts.V2);
 if(pinned){assert.equal(counts.V1,1047);assert.equal(counts.V2,1047);assert.match(document.getElementById('meta').textContent,/固定盤前重播/);assert.match(document.getElementById('meta').textContent,/不納入績效/);}
 console.log(JSON.stringify({date,source,...counts,status:'PASS'}));
}
(async()=>{for(const date of dates.slice(-3))await verify(date);for(const date of dates){if(fs.existsSync(path.join(dir,date,'pinned-replay.tar.gz')))await verify(date,'pinned');}})().catch(e=>{console.error(e);process.exitCode=1});
