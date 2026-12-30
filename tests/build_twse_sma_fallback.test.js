'use strict';
const test=require('node:test'),a=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {daysThrough,normalizeMarket,buildCandidate,avgStrict,run}=require('../scripts/build_twse_sma_fallback');
const {runWithOfficialFallback}=require('../scripts/run_sma_main_source_round');
const dates=['20261224','20261228','20261229','20261230','20261231'];
const mk=(c)=>['測試',c,c,c,c,12345];
const map=new Map(dates.map((d,i)=>[d,new Map([['2330',mk(100+i)],['2317',mk(20+i)],['1101',mk(10+i)]])]));
test('raw five real closes, round market shares and preserve good Fubon row',()=>{
 const old={'2330':{StockName:'台積電','2026/12/31':{Price:'104',Open:'104',High:'104',Low:'104',Volume:'12',SMA5:'102'}}};
 const {data,added}=buildCandidate({dates,daily:map,codes:['2330','2317'],date:'20261231',old});
 a.deepEqual(data['2330'],old['2330']);a.equal(added,1);
 const r=data['2317']['2026/12/31'];a.equal(r.SMA5,'22.00');a.equal(r.SMA20,undefined);a.equal(r.Volume,'12');a.equal(r.Source,'TWSE_MI_INDEX');
});
test('missing, suspended and malformed OHLC never carried forward; long windows require all dates',()=>{
 const changed=new Map(map);changed.set('20261229',new Map([['2330',mk(102)]]));
 const {data,flags}=buildCandidate({dates,daily:changed,codes:['2330','2317'],date:'20261231'});
 a.equal(data['2317'],undefined);a.equal(flags.incomplete_five_actual_closes,1);
 const invalid=new Map(map);invalid.set('20261231',new Map([['2330',['x',100,99,100,104,1000]]]));
 a.equal(buildCandidate({dates,daily:invalid,codes:['2330'],date:'20261231'}).data['2330'],undefined);
 a.equal(avgStrict([1,2,null,4,5],5),null);a.equal(avgStrict([10,10,10,10,10.03],5),'10.01');
});
test('official report requires verified exact date and price table with broad population',()=>{
 const fields=['證券代號','證券名稱','開盤價','最高價','最低價','收盤價','成交股數'];
 const data=Array.from({length:900},(_,i)=>[String(1000+i),'股票','10','12','9','11','12,000']);
 const bytes=Buffer.from(JSON.stringify({stat:'OK',date:'20261231',tables:[{fields,data}]}));
 a.equal(normalizeMarket(bytes,'20261231').rows.get('1000')[5],12000);
 a.throws(()=>normalizeMarket(bytes,'20261230'),/wrong MI_INDEX date/);
 a.throws(()=>normalizeMarket(Buffer.from(JSON.stringify({stat:'OK',date:'20261231',tables:[{fields,data:[]}]})),'20261231'),/coverage/);
});
test('calendar counts exchange sessions only and refuses uncovered years',()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'sma-calendar-'));const c=path.join(dir,'calendar.json');fs.writeFileSync(c,JSON.stringify({years:{2026:['20261225']}}));
 a.deepEqual(daysThrough('20261231',c,5),dates);a.throws(()=>daysThrough('20270104',c,5),/not covered/);fs.rmSync(dir,{recursive:true});
});
test('source failure triggers only verified fallback, Fubon state errors cannot be masked',async()=>{
 const err=Object.assign(Error('probe failed'),{code:'SMA_SOURCE_COMMAND_FAILED'});const fail=()=>{throw err};let calls=0;
 const ok=await runWithOfficialFallback({targetDate:'20261231',sourceRound:fail,fallback:async()=>{calls++;return {ready:true,reason:'twse_official_fallback'}},isQualified:()=>false,log:()=>{}});
 a.equal(ok.source,'TWSE_MI_INDEX');a.equal(calls,1);
 await a.rejects(runWithOfficialFallback({targetDate:'20261231',sourceRound:()=>{throw Error('CAS failure')},fallback:()=>{calls++},isQualified:()=>false}),/CAS failure/);
 a.equal(calls,1);
 await a.rejects(runWithOfficialFallback({targetDate:'20261231',sourceRound:fail,fallback:()=>({ready:false,reason:'same_date_mi_index_missing'}),isQualified:()=>false,log:()=>{}}),/same_date_mi_index_missing/);
});
test('existing good Fubon result preferred, unresolved state never bypassed, partial checkpoint retained',async()=>{
 let calls=0;const good={ready:true,availableDate:'20261231',skipReason:''},blocked={ready:false,availableDate:'',skipReason:'UNRESOLVED_RESERVATION'};
 for(const [source,qualified] of [[good,true],[blocked,false]])a.equal(await runWithOfficialFallback({targetDate:'20261231',sourceRound:()=>source,isQualified:()=>qualified,fallback:()=>{calls++}}),source);
 a.equal(calls,0);
 a.equal(await runWithOfficialFallback({targetDate:'20261231',sourceRound:()=>good,isQualified:()=>false,fallback:()=>{throw Error('missing history')},log:()=>{}}),good);
});
test('missing current MI_INDEX never fetches directly or writes a fallback snapshot',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'sma-source-'));fs.mkdirSync(path.join(dir,'config'));fs.writeFileSync(path.join(dir,'config/twse_non_trading_days.json'),JSON.stringify({years:{2026:[]}}));
 const r=await run({root:dir,date:'20261231',fetcher:()=>{throw Error('must not fetch')}});
 a.equal(r.ready,false);a.equal(r.reason,'same_date_mi_index_missing');a.equal(fs.existsSync(path.join(dir,'data_fubon')),false);fs.rmSync(dir,{recursive:true});
});
