'use strict';
const test=require('node:test'),a=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const m=require('../scripts/collect_mops_material');
const seen='2026-12-28T08:36:05Z',day='20261228';
const raw=[['2368','金像電','115/12/28 16:35','公告子公司分配股利'],['2301','光寶科','115/12/28 15:35','公告買回庫藏股']];
test('date and timestamp validated, no wrong-day data',()=>{a.equal(m.rocDay('115/12/28'),day);a.equal(m.taipeiDay(new Date(seen)),day);a.throws(()=>m.rocDay('115/02/30'));a.throws(()=>m.liveRows(raw,'20261227',seen));a.throws(()=>m.published(day,'25:00'));a.equal(m.liveRows(raw,day,seen)[0].published_at,'2026-12-28T16:35:00+08:00')});
test('same hour preserves first actual seen and independent headlines',()=>{const rows=m.liveRows(raw,day,seen),first=m.mergeLive(null,rows,seen);const later='2026-12-28T09:21:00Z',again=m.mergeLive(first,m.liveRows(raw,day,later),later);a.equal(again.records.length,2);a.equal(again.records[0].first_seen_at,seen);a.equal(m.meaningful(first,again),false)});
test('detail exact seconds upgrade while first observation stays fixed',()=>{const rows=m.liveRows(raw,day,seen),d=new Map([[rows[0].id,{precision:'second',published_at:'2026-12-28T16:35:49+08:00',detail_status:'verified_metadata',body_sha256:'fixture'}]]);const first=m.mergeLive(null,rows,seen,d);a.equal(first.records[0].first_seen_at,seen);a.equal(first.records[0].precision,'second');a.equal(first.records[0].body,undefined)});
test('official previous-day data adds authorized body without backdating observation',()=>{const old=m.mergeLive(null,m.liveRows(raw,day,seen),seen);const t='2026-12-29T00:00:00Z',official=m.officialRows([{出表日期:'1151229',發言日期:'1151228',發言時間:'163549',公司代號:'2368',公司名稱:'金像電','主旨 ':'公告子公司分配股利',符合條款:'第14款',事實發生日:'1151228',說明:'公開資料授權公告。'}],'20261229',t);a.equal(official.day,day);const next=m.reconcile(old,day,official.rows,t);a.equal(next.records[0].first_seen_at,seen);a.equal(next.records[0].open_data_observed_at,t);a.equal(next.records[0].body,'公開資料授權公告。');a.equal(next.reconciliation.status,'partial');a.throws(()=>m.officialRows([{出表日期:'1151228',發言日期:'1151227'}],'20261229',t))});
test('identical title on same minute preserves occurrences and refuses ambiguous matching',()=>{const rows=m.liveRows([raw[0],raw[0]],day,seen);a.notEqual(rows[0].id,rows[1].id);let old=m.mergeLive(null,rows,seen);const q={...rows[0],precision:'second',published_at:'2026-12-28T16:35:49+08:00',body:'test'};let r=m.reconcile(old,day,[q,q],'2026-12-29T00:00:00Z');a.equal(r.reconciliation.status,'partial');a.equal(r.reconciliation.ambiguous.length,1)});
test('empty list and missing are not false complete, category no buy signal',()=>{const d=m.mergeLive(null,[],seen);a.equal(d.records.length,0);a.equal(d.source_count,0);a.equal(m.category('本公司資通安全事故之說明'),'營運風險');a.equal(m.category('公告新藥授權案'),'合約投資／研發');a.equal(m.category('買回庫藏股'),'資本與股權')});
test('schedule every hour :21 independently, no Pages deployment or stock prediction',()=>{const w=fs.readFileSync(path.join(__dirname,'../.github/workflows/collect-mops-material.yml'),'utf8');a.match(w,/cron: '21 \* \* \* \*'/);a.doesNotMatch(w,/deploy-pages|forecast|youtube/i);a.match(w,/playwright:v1\.57\.0-noble/);});

test('container writer trusts only its checked-out workspace before staging',()=>{const w=fs.readFileSync(path.join(__dirname,'../.github/workflows/collect-mops-material.yml'),'utf8');const writer=w.slice(w.indexOf('name: Commit only changed data'));a.match(writer,/git config --global --add safe\.directory "\$GITHUB_WORKSPACE"/);a.ok(writer.indexOf('safe.directory')<writer.indexOf('git add data_mops_material/'));a.doesNotMatch(writer,/safe\.directory ["']?\*/);});

test('official empty only accepted with exact date and selected listed panel',()=>{
 const target='20261231',base={date:'115/12/31',market:'上市公司',caption:'上市公司',rows:[['查無資料']]};
 a.equal(m.validateLiveSnapshot(base,target).kind,'explicit_empty');
 for(const wrong of [{date:'115/12/30'},{date:null},{market:'全部公司'},{caption:'上櫃公司'},{rows:[]},{rows:[['公司代號','公司簡稱','發布時間','主旨','']]},{rows:[['查無資料'],['unexpected']]}])a.equal(m.validateLiveSnapshot({...base,...wrong},target).ready,false);
});
test('dated listed table validates every row, not arbitrary body text',()=>{
 const header=['公司代號','公司簡稱','發布時間','主旨',''];
 const row=['2368','金像電','115/12/31 00:06','測試公告',''];
 const base={date:'115/12/31',market:'上市公司',caption:'上市公司',rows:[header,row]};
 a.equal(m.validateLiveSnapshot(base,'20261231').kind,'dated_rows');
 a.equal(m.validateLiveSnapshot({...base,rows:[header,row,['2301','光寶科','115/12/30 23:59','過期公告','']]},'20261231').ready,false);
 a.equal(m.validateLiveSnapshot({...base,rows:[header,row,['異常']]},'20261231').ready,false);
});
test('waits for midnight transition; stale or malformed source fails closed with reason',async()=>{
 const dates=['115/12/30','115/12/31'];let n=0;
 const page={evaluate:async()=>({date:dates[Math.min(n++,1)],market:'上市公司',caption:'上市公司',rows:[['查無資料']]})};
 a.equal((await m.waitForListedSnapshot(page,'20261231',{timeoutMs:50,intervalMs:1})).kind,'explicit_empty');
 a.equal(n,2);
 const stale={evaluate:async()=>({date:'115/12/30',market:'上市公司',caption:'上市公司',rows:[['查無資料']]})};
 await a.rejects(m.waitForListedSnapshot(stale,'20261231',{timeoutMs:2,intervalMs:1}),/official_date=20261230/);
});

test('live MOPS browser uses Taiwan calendar across UTC midnight',()=>{const s=fs.readFileSync(path.join(__dirname,'../scripts/collect_mops_material.js'),'utf8');a.match(s,/browser\.newPage\(\{timezoneId:'Asia\/Taipei'\}\)/);a.equal(m.taipeiDay(new Date('2026-12-30T16:17:53Z')),'20261231')});

test('OpenAPI compact HHmmss fields may omit leading zeroes; live minute parsing unchanged',()=>{
 const row={出表日期:'1151231',發言日期:'1151230',公司代號:'6446',公司名稱:'測試','主旨 ':'測試公告',符合條款:'第2款',事實發生日:'1151230',說明:'測試內容'};
 const expected={'54024':'05:40:24','70003':'07:00:03','71613':'07:16:13','92112':'09:21:12','163549':'16:35:49','1234':'00:12:34','5':'00:00:05','0':'00:00:00','000005':'00:00:05'};
 for(const [raw,hhmmss] of Object.entries(expected)){const actual=m.officialRows([{...row,發言時間:raw}],'20261231','2026-12-31T04:30:00Z').rows[0];a.equal(actual.published_at,'2026-12-30T'+hhmmss+'+08:00');a.equal(actual.precision,'second')}
 for(const bad of ['246000','126060','240000','1234567','abc','',null,'12:30'])a.throws(()=>m.officialRows([{...row,發言時間:bad}],'20261231','2026-12-31T04:30:00Z'));
 a.equal(m.liveRows([['6446','測試','115/12/30 05:40','測試公告']],'20261230',seen)[0].published_at,'2026-12-30T05:40:00+08:00');
});
