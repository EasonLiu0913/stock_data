'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {rankShortRS,selectEarlyRise,buildRS}=require('../scripts/build_rs_deep_pullback');
test('5-day RS compares all six-bar stocks, rounds top 30% upward, includes ties',()=>{
 const rows=Array.from({length:501},(_,i)=>({code:String(i).padStart(4,'0'),return5:501-i}));
 rows[151].return5=rows[150].return5;
 const r=rankShortRS(rows);assert.equal(r.eligible,501);assert.equal(r.cutoff,151);assert.equal(r.map.get('0150').rank5,151);assert.equal(r.map.get('0151').rank5,151);assert.equal(r.map.get('0152').rank5,153);
});
test('early rise thresholds and exact calculated SMA are strict, volumes are independent',()=>{
 const ranks=rankShortRS(Array.from({length:501},(_,i)=>({code:String(i),return5:501-i})));
 const base={coverage60:60,drawdown60:-20,return20:-.01,red_k:true,close:10,rsi14:30,volume_ratio20:.8};
 const rows=[{...base,code:'0'},{...base,code:'1',rsi14:50,volume_ratio20:1.5},{...base,code:'2',drawdown60:-19.99},{...base,code:'3',return20:0},{...base,code:'4',red_k:false},{...base,code:'5',rsi14:50.01},{...base,code:'6',coverage60:59},{...base,code:'7'},{...base,code:'500'}];
 const ma=new Map(rows.map(s=>[s.code,s.code==='7'?10:9.9]));const chosen=selectEarlyRise(rows,ranks,ma);
 assert.deepEqual(chosen.map(s=>[s.code,s.volume_group]),[['0','shrink'],['1','expansion']]);
});
test('published early-rise seed is dated, includes only qualifying stocks and equals its declared count',()=>{
 const d=require('../public/early-rise-data.json');assert.equal(d.status,'ready');assert.match(d.price_date,/^20\d{6}$/);assert.ok(d.market_date<=d.price_date&&d.flow_date<=d.price_date);
 assert.ok(d.coverage.latest_daily/d.coverage.universe>=.95);assert.equal(d.stocks.length,d.coverage.signals);assert.equal(d.coverage.rs5_cutoff_rank,Math.ceil(d.coverage.eligible_rs5*.3));
 for(const s of d.stocks){assert.ok(s.coverage60===60&&s.drawdown60<=-20&&s.return20<0&&s.rank5<=d.coverage.rs5_cutoff_rank);assert.ok(s.close>s.open&&s.close>s.signal_ma5&&s.rsi14>=30&&s.rsi14<=50);assert.equal(s.volume_group,s.volume_ratio20<=.8?'shrink':s.volume_ratio20>=1.5?'expansion':'normal');assert.ok(Math.abs(s.return5-s.changes[5].return_pct)<1e-8);assert.ok(Number.isFinite(s.median_volume20_lots)&&s.median_volume20_lots>0);}
});

test('daily snapshot builds RS and early rise together, filling a missing daily bar from history',()=>{
 const dates=Array.from({length:80},(_,i)=>String(20260101+i)),u={},daily={},hist={};
 // buildRS treats supplied trading dates as opaque ordered dates; fixture tests only price logic.
 for(let i=0;i<501;i++){const c='T'+String(i).padStart(3,'0');u[c]={Name:c,Industry:'test'};hist[c]={};for(let j=0;j<dates.length;j++){const d=dates[j];daily[d]??={};let v=i===0?(j<60?120-j*.65:81-(j-60)*.4):100;if(i===0&&j>=75)v=[73,74,75,76,79][j-75];const volume=i===0&&j===79?10000:i===0&&j===78?100:i===0&&j>=59&&j<79?j-58:1000;const bar=[v*.99,v*1.01,v*.98,v,volume];daily[d][c]={bar,sma:{}};if(i===1&&j===50){hist[c][d]=bar;delete daily[d][c];}}}
 const r=buildRS({dates,universe:u,daily,hist,market:{data:[]},flow:null,sourceCommit:'test',generatedAt:'fixture'});
 assert.equal(r.coverage.history_fallback_bars,1);assert.equal(r.early_rise.coverage.eligible_rs5,501);assert.deepEqual(r.early_rise.stocks.map(s=>s.code),['T000']);assert.equal(r.early_rise.stocks[0].avg_volume20_lots,14.5);assert.equal(r.early_rise.stocks[0].median_volume20_lots,10.5);assert.equal(r.early_rise.stocks[0].volume_lots,10000);assert.equal(r.early_rise.rule.default_view_avg_volume20_lots,2000);
});

test('early-rise web controls keep original signals and compose liquidity, median, price and volume filters',()=>{
 const fs=require('node:fs'),vm=require('node:vm'),html=fs.readFileSync(require('node:path').join(__dirname,'../public/early-rise.html'),'utf8');
 assert.match(html,/<option value="2000" selected>/);const nodes=new Map(),defaults={search:'',volume:'',liq:'2000',median:'0',maxPrice:'0',sort:'dd'};
 const document={getElementById:id=>{if(!nodes.has(id))nodes.set(id,{value:defaults[id]??'',addEventListener(){}});return nodes.get(id);}};
 const seed=JSON.parse(JSON.stringify(require('../public/early-rise-data.json')));const liquid={code:'A001',name:'流動性佳',industry:'測試',avg_volume20_lots:2000,median_volume20_lots:500,close:100,volume_group:'normal',drawdown60:-25,rank5:1};
 seed.stocks=[liquid,{...liquid,code:'A002',avg_volume20_lots:1999.99},{...liquid,code:'A003',close:100.01,median_volume20_lots:null},{...liquid,code:'A004',avg_volume20_lots:500,median_volume20_lots:499.99}];seed.coverage.signals=seed.stocks.length;
 const ctx=vm.createContext({document,fetch:()=>new Promise(()=>{}),seed});vm.runInContext(html.match(/<script>([\s\S]*?)<\/script>/)[1],ctx);vm.runInContext('init(seed)',ctx);
 const count=()=>nodes.get('filtered').textContent;const update=(id,v)=>{nodes.get(id).value=v;vm.runInContext('render()',ctx);};
 const wanted=seed.stocks.filter(s=>s.avg_volume20_lots>=2000).length;assert.equal(count(),wanted+' / '+seed.stocks.length+' 檔');
 update('liq','0');assert.equal(count(),seed.stocks.length+' / '+seed.stocks.length+' 檔');
 update('liq','2000');update('maxPrice','100');assert.equal(count(),seed.stocks.filter(s=>s.avg_volume20_lots>=2000&&s.close<=100).length+' / '+seed.stocks.length+' 檔');
 update('maxPrice','0');update('median','500');assert.equal(count(),seed.stocks.filter(s=>s.avg_volume20_lots>=2000&&Number.isFinite(s.median_volume20_lots)&&s.median_volume20_lots>=500).length+' / '+seed.stocks.length+' 檔');
 assert.match(nodes.get('head').innerHTML,/20日中位數/);assert.match(nodes.get('cards').innerHTML,/20日中位數/);
});
