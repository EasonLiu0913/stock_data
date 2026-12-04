'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {build,choose,readRecords}=require('../scripts/build_finra_market_shadow');
const root=path.resolve(__dirname,'..');
const receipt='data_finra/margin_statistics/revisions/2026-10/2459c8a4d7f3a5b10b257118cd004d1ab00bc422d726aa2e1949da08578054f9.json';
const file=path.join(root,receipt);
const digest=b=>crypto.createHash('sha256').update(b).digest('hex');
test('real receipt is read and hashed, without rewriting any source',()=>{
 const before=fs.readFileSync(file),row=JSON.parse(before);
 const records=readRecords();
 const found=records.find(x=>x.file===file);
 assert.ok(found);assert.equal(found.sha256,digest(before));
 assert.equal(row.reference_month,'2026-10');assert.equal(row.debit_usd_million,1448360);assert.equal(row.yoy_pct,22.363461);
 assert.equal(row.published_at,null);assert.equal(row.historical_backfill,false);
 assert.deepEqual(fs.readFileSync(file),before);
});
test('real receipt excluded at December 4 open, eligible at simulated December 7 preopen',()=>{
 const records=readRecords().filter(x=>x.file===file);
 assert.equal(records.length,1);
 const past=build({forecast:'20261204',base:'20261203',cutoff:'2026-12-04T01:00:00Z',now:'2026-12-04T11:00:00Z',records});
 const future=build({forecast:'20261207',base:'20261204',cutoff:'2026-12-07T00:00:00Z',now:'2026-12-07T00:00:00Z',records});
 assert.equal(past.status,'UNAVAILABLE');assert.equal(past.metrics,null);assert.equal(past.source,null);
 assert.equal(future.status,'AVAILABLE');assert.equal(future.risk_band,'elevated_expansion');assert.equal(future.metrics.yoy_pct,22.363461);
 assert.equal(future.source.path,receipt);assert.equal(future.source.sha256,digest(fs.readFileSync(file)));
 assert.equal(past.production_score_effect,false);assert.equal(future.production_score_effect,false);
 console.log('PASS actual receipt historical cutoff UNAVAILABLE; simulated future cutoff AVAILABLE; no production scoring');
});
test('missing, inverted and future observation timestamps are rejected',()=>{
 const [r]=readRecords().filter(x=>x.file===file);
 const cutoff=Date.parse('2026-12-07T00:00:00Z');
 for(const observed_at of [undefined,'2026-12-04T00:00:00Z','2026-12-08T00:00:00Z']){
 assert.equal(choose([{...r,row:{...r.row,observed_at}}],cutoff),null);
 }
});

test('actual existing market environment is not modified and reconstructed capture is identified',()=>{
 const envFile=path.join(root,'data_market_environment','20261203','market_environment.json');
 const before=fs.readFileSync(envFile),env=JSON.parse(before);
 assert.equal(env.forecast_date_compact,'20261203');
 const result=build({forecast:env.forecast_date_compact,base:env.base_trade_date_compact,cutoff:env.information_cutoff,now:'2026-12-04T11:00:00Z',records:readRecords()});
 assert.equal(result.capture_kind,'HISTORICAL_RECONSTRUCTION');
 assert.equal(result.status,'UNAVAILABLE');
 assert.equal(result.production_score_effect,false);
 assert.equal(result.information_cutoff,'2026-12-03T01:00:00.000Z');
 assert.deepEqual(fs.readFileSync(envFile),before);
});
test('preopen simulated capture remains distinguishable from late reconstruction',()=>{
 const records=readRecords().filter(x=>x.file===file);
 const params={forecast:'20261207',base:'20261204',cutoff:'2026-12-07T00:00:00Z',records};
 assert.equal(build({...params,now:'2026-12-07T00:30:00Z'}).capture_kind,'PREOPEN_OBSERVATION');
 assert.equal(build({...params,now:'2026-12-07T01:01:00Z'}).capture_kind,'HISTORICAL_RECONSTRUCTION');
});
