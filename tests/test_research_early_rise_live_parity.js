const test=require('node:test'),assert=require('node:assert/strict');
const {candidates,replay}=require('../scripts/research_early_rise_live_parity');
const live=require('../public/early-rise-live');
const stock={code:'1234',close:50,trigger_price:51.5,price_ceiling:52,ma5_min_price:50.5,rsi_min_price:50.2,rsi_max_price:52,drawdown_max_price:52,return20_max_price:52,avg_volume20_lots:2000,required_rise_pct:3};
const bar=p=>[p,p,p,p,100];
function bars(){return Object.fromEntries(Array.from({length:25},(_,i)=>[i,bar(i===0?50:51)]));}
test('candidate selection uses estimated RS, actual live band ignores it',()=>{assert.equal(candidates({stocks:[stock,{...stock,avg_volume20_lots:1999},{...stock,trigger_price:101}]}).length,1);assert.equal(live.band(stock,52).low,50.5);let r=replay(stock,'20261201',bars(),Array(265).fill(1));assert.equal(r.signals.base,16);assert.equal(r.buys.base,51);assert.equal(r.buys.estimated_rs,undefined);assert.equal(r.buys.rvol15,51);});
test('missing minute resets completed streak',()=>{let m=bars();delete m[10];let r=replay(stock,'20261201',m,Array(265).fill(1));assert.equal(r.signals.base,undefined);assert.equal(r.buys.base,undefined);});
test('current partial uses opening trade only, not later close and volume',()=>{let m=bars();m[16]=[50,51,50,51,100000];let r=replay(stock,'20261201',m,Array(265).fill(100000000));assert.equal(r.signals.base,17);assert.equal(r.buys.rvol15,undefined);});
test('fifteenth completed bar still requires new qualifying trade; no late stale fill',()=>{let m=bars();m[16]=bar(50);delete m[17];let r=replay(stock,'20261201',m,Array(265).fill(1));assert.equal(r.buys.base,undefined);});
