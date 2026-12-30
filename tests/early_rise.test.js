'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {rankShortRS,selectEarlyRise,buildRS,ceilTick,floorTick,rsiPrice,rsiFromState,potentialBand,followingTradeDate,nextPotential}=require('../scripts/build_rs_deep_pullback');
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
 seed.stocks=[liquid,{...liquid,code:'A002',avg_volume20_lots:1999.99},{...liquid,code:'A003',close:100.01,median_volume20_lots:null},{...liquid,code:'A004',avg_volume20_lots:500,median_volume20_lots:499.99},...[[300,'A005'],[300.01,'A006'],[500,'A007'],[500.01,'A008']].map(([close,code])=>({...liquid,code,close}))];seed.coverage.signals=seed.stocks.length;
 const ctx=vm.createContext({document,fetch:()=>new Promise(()=>{}),seed});vm.runInContext(html.match(/<script>([\s\S]*?)<\/script>/)[1],ctx);vm.runInContext('init(seed)',ctx);
 const count=()=>nodes.get('filtered').textContent;const update=(id,v)=>{nodes.get(id).value=v;vm.runInContext('render()',ctx);};
 const wanted=seed.stocks.filter(s=>s.avg_volume20_lots>=2000).length;assert.equal(count(),wanted+' / '+seed.stocks.length+' 檔');
 update('liq','0');assert.equal(count(),seed.stocks.length+' / '+seed.stocks.length+' 檔');
 update('liq','2000');update('maxPrice','100');assert.equal(count(),seed.stocks.filter(s=>s.avg_volume20_lots>=2000&&s.close<=100).length+' / '+seed.stocks.length+' 檔');
 for(const max of [300,500]){assert.match(html,new RegExp('<option value="'+max+'">收盤價 ≤'+max+'元'));update('maxPrice',String(max));const selected=seed.stocks.filter(s=>s.avg_volume20_lots>=2000&&s.close<=max);assert.equal(count(),selected.length+' / '+seed.stocks.length+' 檔');assert.deepEqual(Array.from(vm.runInContext('filtered.map(s=>s.code)',ctx)),selected.map(s=>s.code));}
 update('maxPrice','0');update('median','500');assert.equal(count(),seed.stocks.filter(s=>s.avg_volume20_lots>=2000&&Number.isFinite(s.median_volume20_lots)&&s.median_volume20_lots>=500).length+' / '+seed.stocks.length+' 檔');
 assert.match(nodes.get('head').innerHTML,/20日中位數/);assert.match(nodes.get('cards').innerHTML,/20日中位數/);
 assert.match(nodes.get('body').innerHTML,/https:\/\/fubon-ebrokerdj\.fbs\.com\.tw\/z\/zc\/zcw\/zcw1_A001\.djhtm/);assert.match(nodes.get('cards').innerHTML,/zcw1_A001\.djhtm/);
 assert.match(vm.runInContext('stockLink({code:"6505",name:"台塑化"})',ctx),/zcw1_6505\.djhtm" target="_blank" rel="noopener noreferrer"[^>]*>6505 台塑化<\/a>/);
 assert.doesNotMatch(vm.runInContext('stockLink({code:"6505\\\" onclick=\\\"evil",name:"<script>"})',ctx),/<a |<script>/);assert.equal(vm.runInContext('cols[0][1]({code:"6505",name:"台塑化"})',ctx),'6505 台塑化');
});

test('next-date price band respects tick sizes, strict MA5/20-day and dynamic RSI boundaries',()=>{
 assert.equal(ceilTick(50,true),50.1);assert.equal(floorTick(50,true),49.95);assert.equal(floorTick(100,true),99.9);assert.equal(ceilTick(9.99,true),10);
 const f={code:'X',name:'測試',industry:'test',close:80,gain:.4,loss:.5,avg4:80,peak59:120,return20base:100,rs5base:80,avg_volume20_lots:3000,median_volume20_lots:2500,rsi14:rsiFromState({gain:.4,loss:.5})};
 const p=potentialBand(f,0);assert.ok(p);assert.equal(p.trigger_price,80.1);assert.equal(p.price_ceiling,81.3);assert.equal(p.rsi_max_price,81.3);assert.equal(p.ma5_min_price,80.1);
 assert.equal(potentialBand({...f,return20base:80.1},0),null);
 for(const q of [.3,.5]){const price=rsiPrice(f.close,f.gain,f.loss,q),d=price-f.close;assert.ok(Math.abs(rsiFromState({gain:(13*f.gain+Math.max(d,0))/14,loss:(13*f.loss+Math.max(-d,0))/14})-100*q)<1e-8);}
});
test('watch date respects holiday and weekend, fails closed for unknown calendar year',()=>{
 const c={years:{'2026':['20261225'],'2027':['20270101']}};
 assert.equal(followingTradeDate('20261224',c),'20261228');assert.equal(followingTradeDate('20261231',c),'20270104');assert.equal(followingTradeDate('20261231',{years:{'2026':[]}}),null);
 assert.equal(followingTradeDate('20261223',null),null);
});
test('potential seed has dated price bands, distinct confirmed names and sorted gap',()=>{
 const d=require('../public/early-rise-data.json'),p=d.potential;
 assert.equal(p.status,'ready');assert.equal(p.base_date,d.price_date);assert.match(p.target_date,/^20\d{6}$/);
 assert.ok(p.eligible_rs5>=500);assert.equal(p.cutoff_rank,Math.ceil(p.eligible_rs5*.3));assert.equal(p.rule.confirmation_minutes,15);assert.equal(p.rule.intraday_rs_required,false);assert.equal(p.rule.min_intraday_rs_coverage_pct,undefined);assert.match(p.rule.forecast,/after-close candidate estimate, not intraday confirmation/);
 const old=new Set(d.stocks.map(s=>s.code));let gap=0;
 for(const s of p.stocks){assert.ok(!old.has(s.code));assert.ok(s.required_rise_pct>=gap&&s.required_rise_pct<=10+1e-8);assert.ok(s.trigger_price>s.close&&s.trigger_price<=s.price_ceiling);assert.ok(s.trigger_price>=s.ma5_min_price&&s.trigger_price>=s.rs5_estimated_min_price&&s.trigger_price>=s.rsi_min_price);assert.ok(s.price_ceiling<=s.rsi_max_price&&s.price_ceiling<=s.return20_max_price&&s.price_ceiling<=s.drawdown_max_price);assert.ok(Math.abs(s.required_rise_pct-(s.trigger_price/s.close-1)*100)<1e-8);assert.ok(s.avg_volume20_lots>0&&s.median_volume20_lots>0);gap=s.required_rise_pct;}
});
test('potential filters default to 2,000 lots, 100 actual price cap, <=5% and do not modify official signals',()=>{
 const fs=require('node:fs'),vm=require('node:vm'),html=fs.readFileSync(require('node:path').join(__dirname,'../public/early-rise.html'),'utf8');
 const nodes=new Map(),defaults={search:'',volume:'',liq:'2000',median:'0',maxPrice:'0',sort:'dd',potentialSearch:'',potentialGap:'5',potentialLiq:'2000',potentialMax:'100'};
 const document={getElementById:id=>{if(!nodes.has(id))nodes.set(id,{value:defaults[id]??'',addEventListener(){}});return nodes.get(id);}};
 const seed=require('../public/early-rise-data.json'),p=seed.potential;
 const ctx=vm.createContext({document,seed,fetch:()=>new Promise(()=>{})});vm.runInContext(html.match(/<script>([\s\S]*?)<\/script>/)[1],ctx);vm.runInContext('init(seed)',ctx);
 const expected=(g,liq,cap)=>p.stocks.filter(s=>s.required_rise_pct<=g+1e-8&&s.avg_volume20_lots>=liq&&s.trigger_price<=Math.min(s.price_ceiling,cap||Infinity)+1e-8).length+' / '+p.stocks.length+' 檔';
 assert.equal(nodes.get('potentialCount').textContent,expected(5,2000,100));const formal=nodes.get('filtered').textContent;
 nodes.get('potentialGap').value='1';vm.runInContext('renderPotential()',ctx);assert.equal(nodes.get('potentialCount').textContent,expected(1,2000,100));assert.equal(nodes.get('filtered').textContent,formal);
 nodes.get('potentialLiq').value='0';nodes.get('potentialMax').value='0';vm.runInContext('renderPotential()',ctx);assert.equal(nodes.get('potentialCount').textContent,expected(1,0,0));
 assert.match(nodes.get('potentialHead').innerHTML,/預估觸發價/);assert.match(nodes.get('potentialCards').innerHTML,/15分/);
 const visible=p.stocks.filter(s=>s.required_rise_pct<=1+1e-8);for(const s of visible){assert.ok(nodes.get('potentialBody').innerHTML.includes('zcw1_'+s.code+'.djhtm'));assert.ok(nodes.get('potentialCards').innerHTML.includes('zcw1_'+s.code+'.djhtm'));}assert.equal(vm.runInContext('potentialCols[0][1]({code:"6505",name:"台塑化"})',ctx),'6505 台塑化');
});

test('early-rise external research permalink does not pull research archive into Pages artifact',()=>{
 const fs=require('node:fs'),path=require('node:path'),{extractCandidates}=require('../scripts/scan_pages_dependencies.js');
 const html=fs.readFileSync(path.join(__dirname,'../public/early-rise.html'),'utf8');
 assert.match(html,/https:\/\/github\.com\/EasonLiu0913\/stock_data\/commit\/1fdd1c5a5063d715211590440114e02e08ba85e1/);
 assert.equal(extractCandidates(html).directories.has('data_research'),false);
});

test('potential rule preserves RS only for after-close candidate estimation, with no live market-wide coverage gate',()=>{
 const r=nextPotential({result:{price_date:'20261224',source_commit:'fixture'},flatRows:Array.from({length:500},(_,i)=>({code:String(i),return5:0})),features:[{code:'X',name:'測試',close:80,gain:.4,loss:.5,avg4:80,peak59:120,return20base:100,rs5base:80,avg_volume20_lots:3000,median_volume20_lots:2500,rsi14:44}],confirmed:[],calendar:{years:{'2026':['20261225']}}});
 assert.equal(r.target_date,'20261228');assert.equal(r.eligible_rs5,500);assert.equal(r.cutoff_rank,150);assert.equal(r.rule.intraday_rs_required,false);assert.equal(r.rule.min_intraday_rs_coverage_pct,undefined);assert.match(r.rule.forecast,/after-close candidate estimate, not intraday confirmation/);assert.equal(r.rule.confirmation_minutes,15);assert.equal(r.stocks.length,1);assert.equal(r.stocks[0].trigger_price,80.1);
});
