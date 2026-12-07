'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const root=path.resolve(__dirname,'..');
const html=fs.readFileSync(path.join(root,'public/pocket-00981A.html'),'utf8');
const script=html.match(/<script>\s*([\s\S]*?)<\/script>\s*<\/body>/)[1];
const calendar=JSON.parse(fs.readFileSync(path.join(root,'config/twse_non_trading_days.json'),'utf8'));
function app(){
 const ctx=vm.createContext({});
 vm.runInContext(script.replace(/\binit\(\);\s*$/,''),ctx);
 return (expr,vars={})=>{Object.assign(ctx,vars);return vm.runInContext(expr,ctx);};
}
const file=d=>'00981A_holdings_'+d+'.json';
const plain=x=>JSON.parse(JSON.stringify(x));
test('December 3 gap is identified and comparison suppressed',()=>{
 const run=app();
 const c=plain(run('computeHistoryCoverage(files,calendar)',{files:['20261202','20261204'].map(file),calendar}));
 assert.deepEqual(c.missing,['20261203']);
 assert.deepEqual(plain(run('missingBetween("20261202","20261204",coverage)',{coverage:c})),['20261203']);
});
for(const [a,b] of [['20260709','20260713'],['20261022','20261027'],['20261204','20261207']])test('closed dates are not gaps '+a+' '+b,()=>{
 const run=app();assert.deepEqual(plain(run('computeHistoryCoverage(files,calendar).missing',{files:[a,b].map(file),calendar})),[]);
});
test('normal adjacent days have no gap',()=>{const run=app();assert.deepEqual(plain(run('computeHistoryCoverage(files,calendar).missing',{files:['20261201','20261202'].map(file),calendar})),[]);});
test('missing calendar year fails closed',()=>{const run=app();assert.throws(()=>run('computeHistoryCoverage(files,calendar)',{files:[file('20261203')],calendar:{years:{}}}),/交易日曆未覆蓋/);});
test('invalid calendar dates fail closed',()=>{const run=app();assert.throws(()=>run('computeHistoryCoverage(files,calendar)',{files:[file('20261131')],calendar}),/持股日期無效/);});
test('non-trading snapshot rejected',()=>{const run=app();assert.throws(()=>run('computeHistoryCoverage(files,calendar)',{files:[file('20260710')],calendar}),/非交易日/);});
for(const [unit,quantity,expected,display] of [['股',1234567,1234.567,'張'],['口',1533,1533,'口'],['元',11487169610,11487169610,'元'],['元',-2388576232,-2388576232,'元']])test('exact quantity display '+unit+' '+quantity,()=>{
 const run=app();const row=plain(run('enrichHoldingRow(row)',{row:{symbol:'TEST',unit,quantity}}));
 assert.equal(row.quantityLots,expected);assert.equal(row.displayUnit,display);assert.equal(row.quantityChangeLots,null);assert.equal(row.comparisonStatus,'unavailable');
});
test('same unit previous value gives exact futures difference',()=>{
 const run=app();const r=plain(run('previousHoldingsPayload={};previousHoldingsBySymbol=new Map([["TX",{unit:"口",quantity:1500}]]);enrichHoldingRow(row)',{row:{symbol:'TX',unit:'口',quantity:1533}}));
 assert.equal(r.quantityChangeLots,33);assert.equal(r.quantityComparisonStatus,'comparable');
});
test('different units cannot be compared',()=>{
 const run=app();const r=plain(run('previousHoldingsPayload={};previousHoldingsBySymbol=new Map([["X",{unit:"股",quantity:1500}]]);enrichHoldingRow(row)',{row:{symbol:'X',unit:'口',quantity:1533}}));
 assert.equal(r.quantityChangeLots,null);assert.equal(r.quantityComparisonStatus,'missing');
});
test('missing quantity never becomes zero',()=>{const run=app();assert.equal(run('enrichHoldingRow({symbol:"X",unit:"元",quantity:null}).quantityLots'),null);});
test('missing date link cannot silently fall back',()=>assert.ok(html.includes("historyCoverage.missing.includes(getDateFromFile(params.get('holdings')))")));
test('gap blocks prior payload fetch',()=>assert.ok(html.includes('const previousHoldingsFile = comparisonGap.length ? null : priorFile;')));
test('Pages scanner detects calendar and holdings roots',()=>{
 const {extractCandidates}=require('../scripts/scan_pages_dependencies');
 const roots=extractCandidates(html).directories;
 assert.ok(roots.has('config'));assert.ok(roots.has('data_pocket'));
});
