'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const {webcrypto,createHash}=require('node:crypto');
const root=path.resolve(__dirname,'..');
const html=fs.readFileSync(path.join(root,'public/pocket-00981A.html'),'utf8');
const script=html.match(/<script>\s*([\s\S]*?)<\/script>\s*<\/body>/)[1];
const calendar=JSON.parse(fs.readFileSync(path.join(root,'config/twse_non_trading_days.json'),'utf8'));
function app(){
 const ctx=vm.createContext({crypto:webcrypto,TextDecoder});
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

function indexedFixture(){
 const date='20261204', filename=file(date);
 const data={etfId:'00981A',source:'Synthetic Pocket test',fetchedAt:'2026-12-07T05:27:18.557Z',summary:{date,totalRows:1},holdings:[{date,symbol:'2330',quantity:1000,unit:'股'}]};
 const bytes=Buffer.from(JSON.stringify(data));
 const entry={file:filename,source:data.source,fetchedAt:data.fetchedAt,rows:1,sha256:createHash('sha256').update(bytes).digest('hex')};
 const index={schemaVersion:1,etfId:'00981A',mode:'DERIVED_FROM_EXISTING_SNAPSHOTS',start:date,end:date,count:1,entries:{[date]:entry}};
 return {date,filename,data,bytes,entry,index,files:[filename]};
}
test('valid published snapshot index matches file list',()=>{
 const run=app(),f=indexedFixture();
 assert.equal(run('validateSnapshotIndex(index,files).count',f),1);
});
for(const [name,mutate] of [
 ['wrong ETF',f=>f.index.etfId='00982A'],
 ['wrong schema',f=>f.index.schemaVersion=2],
 ['wrong count',f=>f.index.count=2],
 ['wrong start',f=>f.index.start='20261203'],
 ['wrong end',f=>f.index.end='20261207'],
 ['missing file',f=>f.files=[]],
 ['duplicate file',f=>f.files.push(f.filename)],
 ['invalid digest',f=>f.entry.sha256='bad'],
 ['wrong file path',f=>f.entry.file='../bad.json'],
 ['invalid rows',f=>f.entry.rows=0],
 ['invalid source',f=>f.entry.source=''],
 ['invalid fetch time',f=>f.entry.fetchedAt='bad'],
])test('reject index '+name,()=>{
 const run=app(),f=indexedFixture();mutate(f);
 assert.throws(()=>run('validateSnapshotIndex(index,files)',f));
});
test('valid SHA256 snapshot verifies actual raw bytes',async()=>{
 const run=app(),f=indexedFixture();
 assert.deepEqual(plain(await run('verifySnapshotBytes(bytes,entry,date)',f)),f.data);
});
test('one-byte modification is rejected before JSON parsing',async()=>{
 const run=app(),f=indexedFixture();f.bytes=Buffer.concat([f.bytes,Buffer.from(' ')]);
 await assert.rejects(run('verifySnapshotBytes(bytes,entry,date)',f),/SHA256 不符/);
});
for(const [name,mutate] of [
 ['wrong ETF',f=>f.data.etfId='00982A'],
 ['wrong date',f=>f.data.summary.date='20261203'],
 ['mixed row date',f=>f.data.holdings[0].date='20261203'],
 ['wrong source',f=>f.data.source='OTHER'],
 ['wrong retrieval time',f=>f.data.fetchedAt='2026-12-04T00:00:00Z'],
 ['wrong rows',f=>f.data.summary.totalRows=2],
 ['empty rows',f=>f.data.holdings=[]],
])test('reject valid-hash payload with '+name,async()=>{
 const run=app(),f=indexedFixture();mutate(f);
 f.bytes=Buffer.from(JSON.stringify(f.data));f.entry.sha256=createHash('sha256').update(f.bytes).digest('hex');
 await assert.rejects(run('verifySnapshotBytes(bytes,entry,date)',f),/內容與索引不符/);
});
test('missing Web Crypto fails closed',async()=>{
 const run=app(),f=indexedFixture();
 await assert.rejects(run('verifySnapshotBytes(bytes,entry,date)',{...f,crypto:undefined}),/無法執行 SHA256/);
});
test('both selected and prior holdings go through verified fetch',()=>{
 assert.ok(html.includes('previousHoldingsFile ? fetchVerifiedHoldings(basePath, previousHoldingsFile)'));
 assert.ok(html.includes('fetchVerifiedHoldings(basePath, currentHoldingsFile'));
});
test('stale asynchronous responses cannot overwrite current selection',()=>{
 assert.ok(html.includes('if (sequence !== loadSequence) return;'));
});
