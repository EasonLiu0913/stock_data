import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { extract, parse, contentHash, validate, publish } from '../scripts/crawl_moneydj_broker_ranking.mjs';

const now = new Date('2026-12-31T00:00:00.000Z');
const later = new Date('2026-12-31T01:00:00.000Z');
const cols = ['券商名稱', '買進金額', '賣出金額', '差額'];
function fixture() {
  const table = (buy) => [
    { cells: [buy ? '買超' : '賣超'], hrefs: [] },
    { cells: [...cols], hrefs: [] },
    ...Array.from({length:30}, (_,i) => {
      const net = (1000-i*10)*(buy?1:-1);
      const a = (buy?1000+i:2000+i).toString();
      return { cells: ['券商-'+a, (2000+net).toLocaleString('en-US'), '2,000', net.toLocaleString('en-US')],
        hrefs: ['/z/zg/zgb/zgb0.djhtm?a='+a+'&b='+a] };
    })
  ];
  return { title:'券商分點進出金額排行', header:'單位：仟元 ／ 資料日期：2026/12/30', tables:[table(true),table(false)] };
}
const make = (modify=()=>{}, time=now) => {const f=fixture(); modify(f); return parse(f,time);};
test('official date independent of run date, both 30 ranks and SHA256', () => {
  const s=make(); assert.equal(s.source_date,'2026-12-30'); assert.equal(s.buy_over.length,30);
  assert.equal(s.sell_over.length,30); assert.match(s.content_sha256,/^[a-f0-9]{64}$/); validate(s);
});
test('normalization and observation time do not change hash', () => {
  const a=make(), b=make(f=>{f.tables[0][2].cells[1]='３０００'; f.tables[0][2].cells[0]=' 券商-1000 ';},later);
  assert.equal(a.content_sha256,b.content_sha256);
});
test('changed official content changes hash; observed one-unit rounding accepted', () => {
  const a=make(), b=make(f=>{f.tables[0][2].cells[1]='3,001';},later);
  assert.notEqual(a.content_sha256,b.content_sha256);
});
test('reject invalid date, future date, missing unit, malformed structure and incomplete list', () => {
  for(const modify of [
    f=>{f.header='單位：仟元 ／ 資料日期：2026/02/30';},
    f=>{f.header='單位：仟元 ／ 資料日期：2027/01/01';},
    f=>{f.header='資料日期：2026/12/30';},
    f=>{f.tables.pop();}, f=>{f.tables[0].pop();},
    f=>{f.tables[1][0].cells=['買超'];}, f=>{f.tables[0][1].cells[2]='其他';},
    f=>{f.tables[0][2].cells[1]='3,00';}, f=>{f.tables[0][2].cells[1]='3,002';},
    f=>{f.tables[0][2].cells[1]='0'; f.tables[0][2].cells[3]='-2,000';},
    f=>{f.tables[0][2].cells[1]='2,001'; f.tables[0][2].cells[3]='1';},
    f=>{f.tables[0][3].hrefs=f.tables[0][2].hrefs;},
    f=>{f.tables[0][2].hrefs=['https://example.com/'];}
  ]) assert.throws(()=>make(modify));
});
test('observed encoded branch ID is retained as source identifier', () => {
  const s=make(f=>{f.tables[0][2].hrefs=['/z/zg/zgb/zgb0.djhtm?a=9B00&b=003900420032006e'];});
  assert.equal(s.buy_over[0].branch_code,'003900420032006E');
});
test('add, unchanged, changed overwrite, stale, new date, invalid leaves file unmodified', () => {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'moneydj-test-'));
  try {
    const a=make(), b=make(f=>{f.tables[0][2].cells[1]='3,001';},later);
    const first=publish(a,dir); assert.equal(first.status,'ADDED');
    const before=fs.readFileSync(first.file,'utf8');
    assert.equal(publish(make(undefined,later),dir).status,'UNCHANGED');
    assert.equal(fs.readFileSync(first.file,'utf8'),before);
    assert.equal(publish(b,dir).status,'UPDATED');
    const after=fs.readFileSync(first.file,'utf8');
    assert.notEqual(before,after); assert.equal(publish(a,dir).status,'STALE');
    const bad=structuredClone(b); bad.sell_over.pop();
    assert.throws(()=>publish(bad,dir)); assert.equal(fs.readFileSync(first.file,'utf8'),after);
    const tampered=structuredClone(b); tampered.content_sha256='0'.repeat(64);
    assert.throws(()=>publish(tampered,dir));
    assert.equal(publish(make(f=>{f.header='單位：仟元 ／ 資料日期：2026/12/31';},later),dir).status,'ADDED');
    assert.equal(fs.readdirSync(dir).length,2);
  } finally {fs.rmSync(dir,{recursive:true,force:true});}
});
test('corrupt existing snapshot is preserved', () => {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'moneydj-test-'));
  try {
    const file=path.join(dir,'20261230.json'); fs.writeFileSync(file,'INVALID');
    assert.throws(()=>publish(make(),dir)); assert.equal(fs.readFileSync(file,'utf8'),'INVALID');
  } finally {fs.rmSync(dir,{recursive:true,force:true});}
});
test('real Chromium DOM extraction matches fixture; missing header rejected', {skip: process.env.MONEYDJ_LOCAL_NO_BROWSER === '1' && !process.env.CI}, async () => {
  const {chromium}=await import('playwright');
  const browser=await chromium.launch({headless:true,...(process.env.MONEYDJ_TEST_CHROMIUM_EXECUTABLE?{executablePath:process.env.MONEYDJ_TEST_CHROMIUM_EXECUTABLE}:{})});
  try {
    const page=await browser.newPage();
    const f=fixture();
    const html=f.tables.map(t=>'<table>'+t.map(r=>'<tr>'+r.cells.map((c,i)=>'<td>'+(i===0&&r.hrefs.length?'<a href="'+r.hrefs[0].replaceAll('&','&amp;')+'">'+c+'</a>':c)+'</td>').join('')+'</tr>').join('')+'</table>').join('</td><td>');
    await page.setContent('<table id="oMainTable"><tr id="oScrollHead"><td colspan="2">'+f.title+'<div class="t11">'+f.header+'</div></td></tr><tr><td>'+html+'</td></tr></table>');
    assert.equal(contentHash(parse(await extract(page),now)),make().content_sha256);
    await page.locator('#oScrollHead').evaluate(el=>el.remove());
    await assert.rejects(extract(page));
  } finally {await browser.close();}
});
