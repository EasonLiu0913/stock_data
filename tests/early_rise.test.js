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
 for(const s of d.stocks){assert.ok(s.coverage60===60&&s.drawdown60<=-20&&s.return20<0&&s.rank5<=d.coverage.rs5_cutoff_rank);assert.ok(s.close>s.open&&s.close>s.signal_ma5&&s.rsi14>=30&&s.rsi14<=50);assert.equal(s.volume_group,s.volume_ratio20<=.8?'shrink':s.volume_ratio20>=1.5?'expansion':'normal');assert.ok(Math.abs(s.return5-s.changes[5].return_pct)<1e-8);}
});

test('daily snapshot builds RS and early rise together, filling a missing daily bar from history',()=>{
 const dates=Array.from({length:80},(_,i)=>String(20260101+i)),u={},daily={},hist={};
 // buildRS treats supplied trading dates as opaque ordered dates; fixture tests only price logic.
 for(let i=0;i<501;i++){const c='T'+String(i).padStart(3,'0');u[c]={Name:c,Industry:'test'};hist[c]={};for(let j=0;j<dates.length;j++){const d=dates[j];daily[d]??={};let v=i===0?(j<60?120-j*.65:81-(j-60)*.4):100;if(i===0&&j>=75)v=[73,74,75,76,79][j-75];const bar=[v*.99,v*1.01,v*.98,v,1000];daily[d][c]={bar,sma:{}};if(i===1&&j===50){hist[c][d]=bar;delete daily[d][c];}}}
 const r=buildRS({dates,universe:u,daily,hist,market:{data:[]},flow:null,sourceCommit:'test',generatedAt:'fixture'});
 assert.equal(r.coverage.history_fallback_bars,1);assert.equal(r.early_rise.coverage.eligible_rs5,501);assert.deepEqual(r.early_rise.stocks.map(s=>s.code),['T000']);
});
