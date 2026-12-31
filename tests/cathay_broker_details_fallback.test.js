'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const c=require('../scripts/crawl_fubon_broker_details');
const {migratePayloadToRetryQueue}=require('../scripts/crawl_fubon_broker_details_resumable');
const stock={code:'2317',name:'sample',category:'Stock'},date='2026-12-30';
const entry=(name,broker,branch,buy,sell,net)=>({brokerName:name,href:`/z/zc/zco/zco0/zco0.djhtm?a=2317&b=${branch}&BHID=${broker}`,buy:String(buy),sell:String(sell),net:String(net),sharePercent:'1.25%'});
const valid={stockCode:'2317',stockName:'sample',pageDate:'2026/12/30',totalNetBuy:'10',totalNetSell:'8',pairs:[{buy:entry('A','9A00','0039004100300030',15,5,10),sell:entry('B','9800','9800',3,11,8)}]};
test('two providers exact-date URL, no tracking parameters',()=>{for(const n of ['fubon','cathay']){const u=new URL(c.providerUrl(n,stock,date));assert.equal(u.origin,new URL(c.PROVIDERS[n].url).origin);assert.deepEqual([...u.searchParams],[['a','2317'],['e',date],['f',date]])}});
test('Cathay schema maps both broker and branch IDs, preserves actual source',()=>{const v=c.parseBrokerDetails(valid,stock,date,'cathay').data;assert.equal(v.buyBrokers[0].branchId,'0039004100300030');assert.equal(v.sellBrokers[0].netSell,8);assert.equal(v.totals.net,2);assert.equal(v.sourceProvider,'cathay');assert.match(v.sourceUrl,/djinfo.cathaysec.com.tw/)});
test('rejects previous date, missing date, wrong stock, empty trade rows, malformed IDs',()=>{for(const x of [{pageDate:'2026/12/29'},{pageDate:''},{stockCode:'2330'},{stockCode:''},{pairs:[]},{pairs:[{buy:{...valid.pairs[0].buy,href:''},sell:valid.pairs[0].sell}]}])assert.throws(()=>c.parseBrokerDetails({...valid,...x},stock,date,'cathay'))});
test('positive official volume and missing count do not allow no-data classification',()=>{const evidence={map:new Map([['2317',1000]]),rel:'test',sha256:'hash'};assert.equal(c.officialNoTrade(stock,date,evidence),null);assert.equal(c.officialNoTrade(stock,date,null),null);evidence.map.set('2317',0);const x=c.officialNoTrade(stock,date,evidence);assert.equal(x.officialEvidence.volumeShares,0);assert.equal(x.officialEvidence.date,date)});
test('auto is now a Cathay-only alias and never probes retired Fubon',async()=>{let url;const calls=[];const page={goto:async u=>{url=u;calls.push(u);return {status:()=>u.includes('fubon-ebrokerdj')?503:200}},url:()=>url,evaluate:async()=>valid,close:async()=>{}};const r=await c.selectProvider({newPage:async()=>page},stock,date,{provider:'auto'});assert.equal(r.provider,'cathay');assert.equal(calls.length,1);assert.match(calls[0],/djinfo.cathaysec.com.tw/);assert.equal(c.parseArgs([]).provider,'cathay');assert.throws(()=>c.parseArgs(['--provider','fubon']))});
test('stops on Cathay refusal, no further retry',async()=>{let url;let count=0;const page={goto:async u=>{url=u;count++;return {status:()=>429}},url:()=>url,close:async()=>{}};await assert.rejects(c.selectProvider({newPage:async()=>page},stock,date,{provider:'cathay'}),e=>e.providerBlocked===true);assert.equal(count,1)});
test('official no-trade receipt is terminal even during normal retry migration',()=>{const row=c.officialNoTrade(stock,date,{map:new Map([['2317',0]]),rel:'test',sha256:'hash'});const p={stocks:{},unavailableStocks:[row],failedStocks:[],stockUniverse:{expectedStockCount:1}};const result=migratePayloadToRetryQueue(p);assert.equal(result.pendingCount,0);assert.equal(p.unavailableStocks[0].officialEvidence.volumeShares,0)});
test('different provider choice and actual source counts are explicit',()=>{let p=c.createEmptyPayload(date,{sourceFiles:[],universeHash:'x',stocks:[stock]});c.mergeResults(p,[c.parseBrokerDetails(valid,stock,date,'cathay')],{stocks:[stock]});assert.deepEqual(p.sourceProviders,{cathay:1});assert.match(p.source,/Cathay/);assert.equal(p.complete,true)});
test('frozen 12/30 universe checked against preceding original hash; unchanged target date and delisted stock',()=>{const u=c.historicalUniverse(date);assert.equal(u.stocks.length,1409);assert.equal(u.stocks.some(s=>s.code==='6674'),true);assert.equal(u.stocks.some(s=>s.code==='009837'),false);const e=c.officialTradingEvidence(date,u);const n=u.stocks.filter(s=>c.officialNoTrade(s,date,e));assert.equal(n.length,23);assert.equal(u.stocks.length-n.length,1386)});
test('isolated publication and daily monitor reject mismatched provider/date or unverifiable no-trade receipt',()=>{
 const {validateCompletePayload}=require('../scripts/crawl_fubon_broker_date_isolated');
 const u={stocks:[stock],sourceFiles:[],universeHash:'x'};
 const p=c.createEmptyPayload(date,u);c.mergeResults(p,[c.parseBrokerDetails(valid,stock,date,'cathay')],u);
 assert.deepEqual(validateCompletePayload(p,date),[]);
 const stale=structuredClone(p);stale.stocks['2317'].sourceUrl=stale.stocks['2317'].sourceUrl.replaceAll(date,'2026-12-29');
 assert.ok(validateCompletePayload(stale,date).some(x=>x.includes('來源證據')));
 const bad=structuredClone(p);bad.sourceProviders={fubon:1};assert.ok(validateCompletePayload(bad,date).some(x=>x.includes('來源計數')));
});

test('actual 1402 dropdown header does not obscure the exact detail stock and date',()=>{
    // Observed 2026-12-31: chart contains stock/bond options on separate lines,
    // while the actual historical detail header and both broker links identify 1402.
    const chart='遠東新(1402)\n遠東新E1永(140201)\n遠東新E2永(140202)\n 主力進出比較圖';
    assert.equal(chart.match(/^(.+?)\(([^)]+)\)主力進出比較圖/m),null);
    const detail='遠東新(1402) 券商分點-進出明細\n單位：張　最後更新日：2026/12/30';
    const make=(broker,buy,sell,net)=>({brokerName:broker,href:'/z/zc/zco/zco0/zco0.djhtm?a=1402&b=9100&BHID=9100',buy:String(buy),sell:String(sell),net:String(net),sharePercent:'20.52%'});
    const data={detailHeaders:[detail],totalNetBuy:'6317',totalNetSell:'5939',pairs:[{buy:make('群益金鼎',2010,0,2010),sell:make('元大證券',630,5647,5017)}]};
    const actual=c.parseBrokerDetails(data,{code:'1402',name:'遠東新',category:'Stock'},'2026-12-30','cathay');
    assert.equal(actual.data.stockCode,'1402');assert.equal(actual.data.date,'2026-12-30');
    assert.equal(actual.data.buyBrokers[0].netBuy,2010);assert.equal(actual.data.sellBrokers[0].netSell,5017);
});
test('detail header identity allows whitespace/fullwidth punctuation but refuses chart-only and inconsistent headers',()=>{
    assert.deepEqual(c.parseDetailHeaders(['遠東新（1402）  券商分點－進出明細\n資料日期: 2026/12/30']),{stockCode:'1402',stockName:'遠東新',pageDate:'2026/12/30'});
    assert.equal(c.parseDetailHeaders(['遠東新(1402)主力進出比較圖']).stockCode,'');
    assert.throws(()=>c.parseDetailHeaders(['遠東新(1402) 券商分點-進出明細\n最後更新日：2026/12/30','其他(1403) 券商分點-進出明細\n最後更新日：2026/12/30']),/互相矛盾/);
    assert.throws(()=>c.parseDetailHeaders(['遠東新(1402) 券商分點-進出明細\n最後更新日：2026/12/30','遠東新(1402) 券商分點-進出明細\n最後更新日：2026/12/31']),/互相矛盾/);
});
test('visible detail header wins over unrelated chart metadata; wrong or missing broker-link stock is rejected',()=>{
    const good={...valid,stockCode:'WRONG',pageDate:'2026/12/31',detailHeaders:['sample(2317) 券商分點-進出明細\n最後更新日：2026/12/30']};
    assert.equal(c.parseBrokerDetails(good,stock,date,'cathay').data.date,date);
    for(const href of ['/z/zc/zco/zco0/zco0.djhtm?a=9999&b=9800&BHID=9800','/z/zc/zco/zco0/zco0.djhtm?b=9800&BHID=9800']){
        const wrong=structuredClone(good);wrong.pairs[0].sell.href=href;
        assert.throws(()=>c.parseBrokerDetails(wrong,stock,date,'cathay'),/分點明細連結股票代碼不符/);
    }
    assert.throws(()=>c.parseBrokerDetails({...good,detailHeaders:[]},stock,date,'cathay'),/股票代碼不符/);
    assert.throws(()=>c.parseBrokerDetails({...good,detailHeaders:['sample(2317) 券商分點-進出明細\n最後更新日：2026/12/31']},stock,date,'cathay'),/日期不符/);
});
