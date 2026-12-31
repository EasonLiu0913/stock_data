'use strict';
const test=require('node:test'), assert=require('node:assert/strict');
const fs=require('node:fs'), os=require('node:os'), path=require('node:path'), crypto=require('node:crypto'), {execFileSync}=require('node:child_process');
const checkpoint=require('../scripts/lib/cathay_checkpoint');
const isolated=require('../scripts/crawl_fubon_broker_date_isolated');
const crawler=require('../scripts/crawl_fubon_broker_details');
const iso='2026-12-31';
function git(cwd,...args){return execFileSync('git',args,{cwd,encoding:'utf8',stdio:['ignore','pipe','ignore']}).trim();}
function checkout(dir,remote){fs.mkdirSync(dir);git(dir,'init');git(dir,'remote','add','origin',remote);return dir;}
function createPayload(){
  const universe={stocks:[{code:'2330',name:'TSMC',category:'Stock'},{code:'2317',name:'Hon Hai',category:'Stock'},{code:'1101',name:'TCC',category:'Stock'}],universeHash:'fixed',sourceFiles:[]};
  universe.universeHash=crypto.createHash('sha256').update(universe.stocks.map(r=>[r.code,r.name,r.category].join('|')).join('\n')).digest('hex');
  const [a,b,c]=universe.stocks;
  const evidence={map:new Map([[a.code,1000],[b.code,2000],[c.code,0]]),rel:'exact',sha256:'a'.repeat(64)};
  const row={stockCode:a.code,stockName:a.name,category:a.category,date:iso,sourceProvider:'cathay',sourceUrl:crawler.providerUrl('cathay',a,iso),buyBrokers:[{brokerName:'A',buy:10,sell:0,netBuy:10,sharePercent:null}],sellBrokers:[{brokerName:'B',buy:0,sell:7,netSell:7,sharePercent:null}],totals:{netBuy:10,netSell:7,net:3}};
  const p=crawler.createEmptyPayload(iso,universe);
  crawler.mergeResults(p,[{status:'success',code:a.code,data:row},crawler.officialNoTrade(c,iso,evidence),{status:'failed',code:b.code,name:b.name,category:b.category,error:'missing'}],universe);
  return {p,universe,evidence,row,a,b,c};
}
test('partial validates only correct date, universe, source, numerical and official no-trade evidence',()=>{
  const {p,universe,evidence}=createPayload();
  assert.deepEqual(crawler.validateWorkingCheckpoint(p,iso,universe,evidence),[]);
  assert.ok(isolated.validateCompletePayload(p,iso).length);
  assert.deepEqual([...crawler.completedCodes(p)].sort(),['1101','2330']);
  assert.ok(crawler.validateWorkingCheckpoint({...p,date:'2026-12-30'},iso,universe,evidence).length);
  assert.ok(crawler.validateWorkingCheckpoint(p,iso,{...universe,universeHash:'different'},evidence).length);
  const bad=structuredClone(p);bad.stocks['2330'].sourceUrl=crawler.providerUrl('cathay',{code:'2317'},iso);
  assert.ok(crawler.validateWorkingCheckpoint(bad,iso,universe,evidence).length);
  const missing=structuredClone(p);missing.unavailableStocks[0].officialEvidence.sha256='b'.repeat(64);
  assert.ok(crawler.validateWorkingCheckpoint(missing,iso,universe,evidence).length);
});
test('actual independent runners persist, restore only pending, reject competing stale push and preserve date separation',()=>{
  const previous=process.env.CATHAY_DURABLE_CHECKPOINT;process.env.CATHAY_DURABLE_CHECKPOINT='true';
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'cathay-durable-'));
  try{
    git(root,'init','--bare','remote.git');
    const remote=path.join(root,'remote.git');
    const one=checkout(path.join(root,'one'),remote),two=checkout(path.join(root,'two'),remote),three=checkout(path.join(root,'three'),remote);
    function files(r,day=iso){const dir=path.join(r,day);fs.mkdirSync(dir,{recursive:true});return {isoDate:day,workDir:dir,filePath:path.join(dir,'payload.json'),root:r};}
    const f1=files(one),f2=files(two),f3=files(three);
    const {p,universe,evidence,row,b}=createPayload();
    assert.equal(checkpoint.restore(f1),null);
    fs.writeFileSync(f1.filePath,JSON.stringify(p));
    const sha1=checkpoint.save(f1.filePath,p,universe,one);
    assert.equal(checkpoint.restore(f2),sha1);
    assert.equal(checkpoint.restore(f3),sha1);
    const restored=JSON.parse(fs.readFileSync(f2.filePath));
    assert.deepEqual(restored,p);
    assert.deepEqual(checkpoint.readUniverse(f2.workDir,iso).stocks,universe.stocks);
    assert.throws(()=>checkpoint.verifyUniverse({...universe,date:iso,stocks:universe.stocks.slice(1)},iso,p),/hash/);
    assert.deepEqual(crawler.validateWorkingCheckpoint(restored,iso,universe,evidence),[]);
    assert.deepEqual(universe.stocks.filter(s=>!crawler.completedCodes(restored).has(s.code)).map(s=>s.code),['2317']);
    crawler.mergeResults(restored,[{status:'success',code:b.code,data:{...row,stockCode:b.code,stockName:b.name,sourceUrl:crawler.providerUrl('cathay',b,iso)}}],universe);
    assert.equal(restored.complete,true);
    assert.deepEqual(crawler.validateWorkingCheckpoint(restored,iso,universe,evidence),[]);
    fs.writeFileSync(f2.filePath,JSON.stringify(restored));
    const sha2=checkpoint.save(f2.filePath,restored,universe,two);
    assert.notEqual(sha2,sha1);
    assert.equal(checkpoint.save(f2.filePath,restored,universe,two),sha2);
    p.generatedAt='2027-01-01T01:00:00Z';fs.writeFileSync(f3.filePath,JSON.stringify(p));
    assert.throws(()=>checkpoint.save(f3.filePath,p,universe,three),/push not verified/);
    assert.equal(git(root,'--git-dir=remote.git','rev-parse',checkpoint.dateRef(iso)),sha2);
    assert.equal(checkpoint.restore(files(three,'2026-12-30')),null);
    assert.equal(git(root,'--git-dir=remote.git','for-each-ref','--format=%(refname)'),checkpoint.dateRef(iso));
  }finally{previous===undefined?delete process.env.CATHAY_DURABLE_CHECKPOINT:process.env.CATHAY_DURABLE_CHECKPOINT=previous;fs.rmSync(root,{recursive:true,force:true});}
});
