'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {freeze,parseReport,build,valuation,refMatches}=require('../scripts/build_early_rise_tracking');
const cal={years:{'2026':['20261225'],'2027':['20270101']}};
const orig={schema_version:1,status:'ready',price_date:'20261224',generated_at:'2026-12-24T08:00:00Z',source_commit:'a'.repeat(40),coverage:{eligible_rs5:1020,signals:4},stocks:[{code:'6505',name:'台塑化',close:76.5,avg_volume20_lots:2000},{code:'2883',name:'凱基金',close:28.4,avg_volume20_lots:2001},{code:'2887',name:'台新新光金',close:31.9,avg_volume20_lots:10000},{code:'1234',name:'不足量',close:20,avg_volume20_lots:1999}]};
const cohort=freeze(orig,cal,{capturedAt:'2026-12-24T08:01:00Z'});
const quotes={'20261228':{'6505':[76.1,73.3,1000,3.3,'-'],'2883':[28.65,28.4,1000,.25,'-'],'2887':[32.1,31.35,1000,.75,'-']},'20261229':{'6505':[74.4,78,1000,4.7,'+'],'2883':[28.7,28.95,1000,.55,'+'],'2887':[31.35,31.65,1000,.3,'+']},'20261230':{'6505':[76.5,82.1,1000,4.1,'+'],'2883':[28.85,29.3,1000,.35,'+'],'2887':[31.6,31.5,1000,.15,'-']}};
function report(date){const z=quotes[date];if(!z)return {valid:false,rows:{},source:{status:'missing'}};return {valid:true,rows:Object.fromEntries(Object.entries(z).map(([k,[open,close,volume,change,sign]])=>[k,{open,close,volume,change,sign}])),source:{status:'ready',commit:'a'.repeat(40),sha256:'b'.repeat(64),path:'data_twse_mi_index/'+date+'_twse_mi_index.json'}};}
function run(asOf,cohorts=[cohort],r=report,sealed={}){return build({cohorts,calendar:cal,report:r,asOf,sourceCommit:'a'.repeat(40),sealed});}
test('freeze default rule and skip weekend/holiday',()=>{assert.equal(cohort.entry_date,'20261228');assert.deepEqual(cohort.stocks.map(s=>s.code),['6505','2883','2887']);assert.equal(orig.stocks.length,4);});
test('exact real 12/28 three-day net totals',()=>{const b=run('20261230').batches[0];assert.equal(b.rows[0].open,76.1);assert.deepEqual(b.summary.map(s=>Math.round(s.net)),[-4584,942,5223]);assert.deepEqual(b.summary.map(s=>s.wins),[0,2,2]);assert.equal(Math.round(b.summary[2].net_return_pct*100),381);assert.equal(Math.round(b.summary[2].cost),137045);});
test('future days ignored and no partial portfolio totals',()=>{let calls=[];const b=run('20261228',[cohort],(d)=>{calls.push(d);return report(d)}).batches[0];assert.deepEqual(calls,['20261228']);assert.equal(b.summary[0].complete,true);assert.equal(b.summary[1].status,'not_due');assert.equal(b.summary[1].net,null);assert.equal(b.rows[0].track[2].valuation,null);});
test('missing quote never invents gain or forward fills',()=>{const r=d=>{const x=report(d);if(d==='20261229')delete x.rows['2883'];return x;};const b=run('20261230',[cohort],r).batches[0];assert.equal(b.summary[1].net,null);assert.equal(b.summary[1].covered,2);assert.equal(b.summary[2].net,null);});
test('unverified reference price resets do not yield net P&L',()=>{assert.equal(refMatches(75,{close:70,change:0,sign:'X'}),false);const b=run('20261230',[cohort],d=>{const q=report(d);if(d==='20261229')q.rows['6505'].sign='X';return q;}).batches[0];assert.equal(b.rows[0].track[1].status,'reference_unverified');assert.equal(b.summary[2].covered,2);});
test('immutable completed batch avoids rereading older market files',()=>{const orig=run('20261230').batches[0];const r=run('20270104',[cohort],()=>{throw Error('should not read sealed batch')},{[cohort.entry_date]:orig});assert.deepEqual(r.batches[0],orig);});
test('after-open freeze is marked late',()=>{const b=freeze(orig,cal,{capturedAt:'2026-12-28T07:30:00Z'});assert.equal(run('20261230',[b]).batches[0].late,true);});
test('empty cohort is retained without bogus zero-return',()=>{const c={...cohort,stocks:[]};const b=run('20261230',[c]).batches[0];assert.equal(b.summary[0].status,'empty');assert.equal(b.summary[0].net,null);});
test('report rejects mismatched dates and bad data',()=>{const x={date:'20261228',stat:'OK',tables:[{fields:['證券代號','證券名稱','開盤價','收盤價','成交股數','漲跌價差','漲跌(+/-)'],data:[['6505','台塑化','76.1','73.3','123,000','3.3','<p>-</p>']]}]};assert.equal(parseReport(x,'20261228',new Set(['6505']))['6505'].open,76.1);assert.throws(()=>parseReport(x,'20261229',new Set(['6505'])));});
test('fee math includes both commissions and full sell tax',()=>{const v=valuation(76.1,82.1);assert.equal(Math.round(v.fees),225);assert.equal(Math.round(v.tax),246);assert.equal(Math.round(v.net),5528);});

test('actual frontend renderer selects original 12/28, links proof, late cohort pending days',async()=>{
 const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path'),els=new Map();
 class E {
  constructor(tag){this.tagName=tag;this.children=[];this.value='';this.hidden=true;this._text='';this.listeners={};}
  set textContent(v){this._text=String(v);this.children=[];}
  get textContent(){return this._text+this.children.map(c=>c.textContent).join('');}
  append(...x){this.children.push(...x);}
  replaceChildren(...x){this._text='';this.children=x;}
  addEventListener(k,f){this.listeners[k]=f;}
  setAttribute(k,v){this[k]=v;}
 }
 const el=id=>{if(!els.has(id))els.set(id,new E(id));return els.get(id);};
 const doc={getElementById:el,createElement:t=>new E(t),createTextNode:t=>{const e=new E('#text');e.textContent=t;return e;}};
 const page=fs.readFileSync(path.join(__dirname,'../public/early-rise.html'),'utf8');
 assert(page.indexOf('id="app"')<page.indexOf('id="next-potential"'));assert(page.indexOf('id="next-potential"')<page.indexOf('id="three-day-tracking"'));
 const data=require('../public/early-rise-tracking-data.json');
 vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../public/early-rise-tracking.js'),'utf8'),{document:doc,location:{search:'?batch=20261228'},URLSearchParams,Intl,Date,Math,Number,encodeURIComponent,fetch:async()=>({ok:true,json:async()=>data})});
 await new Promise(r=>setImmediate(r));assert.equal(el('trackBatch').value,'20261228');assert.equal(el('trackContent').hidden,false);assert.equal(el('trackBody').children.length,3);assert.match(el('trackSummary').textContent,/\+5,223 元/);assert.match(el('trackSummary').textContent,/\+3.81%/);
 assert(el('trackProof').children.some(x=>String(x.href).includes('20261228_twse_mi_index.json')));
 const inputs=e=>[...(e.tagName==='input'?[e]:[]),...e.children.flatMap(inputs)];
 const summary=()=>el('trackSummary').textContent;
 assert.equal(inputs(el('trackBody')).length,3);assert.equal(inputs(el('trackCards')).length,3);assert(inputs(el('trackBody')).every(x=>x.checked));assert(inputs(el('trackCards')).every(x=>x.checked));assert.equal(el('trackAll').checked,true);
 const desktop=inputs(el('trackBody')),mobile=inputs(el('trackCards'));
 desktop[1].checked=false;desktop[1].listeners.change();mobile[2].checked=false;mobile[2].listeners.change();
 assert.deepEqual(desktop.map(x=>x.checked),[true,false,false]);assert.deepEqual(mobile.map(x=>x.checked),[true,false,false]);assert.equal(el('trackAll').indeterminate,true);assert.match(el('trackSelectedCount').textContent,/1 \/ 3/);assert.match(summary(),/\+5,528 元/);assert.match(summary(),/\+7.25%/);assert.match(summary(),/投入成本76,208 元/);assert.match(summary(),/手續費225 元/);assert.match(summary(),/交易稅246 元/);assert(!summary().includes('+5,223 元'));
 desktop[0].checked=false;desktop[0].listeners.change();assert.equal(el('trackAll').checked,false);assert.equal(el('trackAll').indeterminate,false);assert.match(el('trackSelectedCount').textContent,/0 \/ 3/);assert.equal((summary().match(/0.00%/g)||[]).length,3);assert.match(summary(),/投入成本0 元持股市值0 元手續費0 元交易稅0 元淨損益0 元/);assert(!summary().includes('+5,528 元'));assert(!summary().includes('+5,223 元'));
 el('trackAll').checked=true;el('trackAll').onchange();assert(desktop.every(x=>x.checked));assert(mobile.every(x=>x.checked));assert.match(summary(),/\+5,223 元/);
 el('trackAll').checked=false;el('trackAll').onchange();assert(desktop.every(x=>!x.checked));assert.equal((summary().match(/0.00%/g)||[]).length,3);
 el('trackAll').checked=true;el('trackAll').onchange();

 el('trackBatch').value='20261229';el('trackBatch').listeners.change();assert.equal(el('trackBody').children.length,2);assert.match(el('trackNotice').textContent,/原部署版本重播/);assert.match(el('trackSummary').textContent,/\+7,124 元/);assert(el('trackSource').children.some(x=>String(x.href).includes('52356628781/job/161941519333')));el('trackBatch').value='20261230';el('trackBatch').listeners.change();assert.equal(el('trackBody').children.length,7);assert.match(el('trackNotice').textContent,/開盤後/);assert.match(el('trackSummary').textContent,/01\/04/);assert.match(el('trackSummary').textContent,/尚未到期/);assert(inputs(el('trackBody')).every(x=>x.checked));const first=inputs(el('trackBody'));first[0].checked=false;first[0].listeners.change();assert.match(summary(),/尚未到期/);assert.match(el('trackSelectedCount').textContent,/6 \/ 7/);el('trackAll').checked=false;el('trackAll').onchange();assert.equal((summary().match(/0.00%/g)||[]).length,3);assert(!summary().includes('尚未到期'));
});

test('pinned original deployment replay distinguishes original publication time and later capture',()=>{
 const c={...cohort,provenance:'pinned_deployment_replay',captured_at:'2026-12-30T08:30:00Z',original_deployment:{status:'success',published_at:'2026-12-28T00:00:00Z',job_url:'https://github.com/EasonLiu0913/stock_data/actions/runs/52356628781/job/161941519333',coverage_match:true}};
 assert.equal(run('20261230',[c]).batches[0].late,false);
 assert.throws(()=>run('20261230',[{...c,original_deployment:{...c.original_deployment,coverage_match:false}}]));
 const actual=require('../public/early-rise-tracking-data.json').batches.find(b=>b.entry_date==='20261229');assert.equal(actual.provenance,'pinned_deployment_replay');assert.equal(actual.rows.length,2);assert.deepEqual(actual.rows.map(s=>s.code),['2376','1326']);assert.equal(actual.summary[2].net,null);
});
