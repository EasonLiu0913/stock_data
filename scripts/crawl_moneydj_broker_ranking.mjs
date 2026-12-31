import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';

export const SOURCE = 'https://www.moneydj.com/Z/ZG/ZGB/ZGB.djhtm';
export const OUTPUT = 'data_moneydj/broker_ranking';
const UNIT = '仟元';
const COUNT = 30;
const normalize = s => String(s ?? '').normalize('NFKC').trim().replace(/\s+/gu, ' ');
const taipeiDate = date => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
function dateValid(s) {
  return /^\d{4}-\d{2}-\d{2}$/.test(s) && Number.isFinite(Date.parse(s)) && new Date(s).toISOString().slice(0, 10) === s;
}
function integer(text) {
  const s = normalize(text);
  assert.match(s, /^-?(?:\d+|\d{1,3}(?:,\d{3})+)$/, 'invalid amount');
  const n = Number(s.replaceAll(',', ''));
  assert(Number.isSafeInteger(n), 'unsafe amount');
  return n === 0 ? 0 : n;
}

// Evaluate the complete, single DOM snapshot; never follow individual broker links.
export async function extract(page) {
  return page.evaluate(() => {
    const roots = document.querySelectorAll('#oMainTable');
    if (roots.length !== 1) throw Error('missing/duplicate ranking root');
    const root = roots[0];
    const heads = root.querySelectorAll('tr#oScrollHead div.t11');
    if (heads.length !== 1) throw Error('missing/duplicate official date');
    const head = heads[0];
    return {
      header: head.textContent,
      title: head.closest('tr').textContent.replace(head.textContent, ''),
      tables: Array.from(root.querySelectorAll('table'), table =>
        Array.from(table.rows, row => ({
          cells: Array.from(row.cells, cell => cell.textContent),
          hrefs: Array.from(row.cells[0]?.querySelectorAll('a') ?? [], a => a.getAttribute('href'))
        })))
    };
  });
}
function parseList(table, label) {
  assert.equal(table.length, COUNT + 2, label + ' row count');
  assert.deepEqual(table[0].cells.map(normalize), [label]);
  assert.deepEqual(table[1].cells.map(normalize), ['券商名稱', '買進金額', '賣出金額', '差額']);
  return table.slice(2).map((row, i) => {
    assert.equal(row.cells.length, 4);
    assert.equal(row.hrefs.length, 1);
    const url = new URL(row.hrefs[0], SOURCE);
    assert.equal(url.origin, new URL(SOURCE).origin);
    assert.equal(url.pathname.toLowerCase(), '/z/zg/zgb/zgb0.djhtm');
    assert.equal(url.searchParams.getAll('a').length, 1);
    assert.equal(url.searchParams.getAll('b').length, 1);
    return {
      rank: i + 1,
      broker_code: url.searchParams.get('a').toUpperCase(),
      branch_code: url.searchParams.get('b').toUpperCase(),
      broker_name: normalize(row.cells[0]),
      buy_amount: integer(row.cells[1]),
      sell_amount: integer(row.cells[2]),
      net_amount: integer(row.cells[3])
    };
  });
}
function canonical(snapshot) {
  assert.equal(snapshot.schema_version, 1);
  assert.equal(snapshot.source_url, SOURCE);
  assert.equal(snapshot.unit, UNIT);
  assert(dateValid(snapshot.source_date), 'invalid official date');
  assert(typeof snapshot.fetched_at === 'string' && Number.isFinite(Date.parse(snapshot.fetched_at))
    && new Date(snapshot.fetched_at).toISOString() === snapshot.fetched_at, 'invalid observation time');
  assert(snapshot.source_date <= taipeiDate(new Date(snapshot.fetched_at)), 'future official date');
  const seen = new Set();
  function check(rows, buy) {
    assert(Array.isArray(rows) && rows.length === COUNT, 'incomplete ranking');
    let prev;
    return rows.map((r, i) => {
      assert.equal(r.rank, i + 1);
      assert.match(r.broker_code, /^[A-Z0-9]{4}$/);
      assert.match(r.branch_code, /^(?:[A-Z0-9]{4}|[A-F0-9]{16})$/);
      assert(typeof r.broker_name === 'string' && r.broker_name && normalize(r.broker_name) === r.broker_name);
      const key = r.broker_code + '/' + r.branch_code;
      assert(!seen.has(key), 'duplicate broker branch');
      seen.add(key);
      for (const n of [r.buy_amount, r.sell_amount, r.net_amount]) assert(Number.isSafeInteger(n));
      assert(r.buy_amount >= 0 && r.sell_amount >= 0);
      assert(Math.abs(r.buy_amount - r.sell_amount - r.net_amount) <= 1, 'amount mismatch');
      assert(buy ? r.net_amount > 0 : r.net_amount < 0, 'invalid direction');
      if (prev !== undefined) assert(buy ? prev >= r.net_amount : prev <= r.net_amount, 'invalid ranking order');
      prev = r.net_amount;
      return { rank: r.rank, broker_code: r.broker_code, branch_code: r.branch_code,
        broker_name: r.broker_name, buy_amount: r.buy_amount, sell_amount: r.sell_amount, net_amount: r.net_amount };
    });
  }
  return { schema_version: 1, source_date: snapshot.source_date, unit: UNIT,
    buy_over: check(snapshot.buy_over, true), sell_over: check(snapshot.sell_over, false) };
}
export function contentHash(snapshot) {
  return createHash('sha256').update(JSON.stringify(canonical(snapshot))).digest('hex');
}
export function parse(raw, fetchedAt = new Date()) {
  assert.equal(normalize(raw.title), '券商分點進出金額排行');
  const match = normalize(raw.header).match(/^單位:\s*仟元\s*\/\s*資料日期:\s*(\d{4})\/(\d{2})\/(\d{2})$/u);
  assert(match, 'missing authoritative date/unit');
  assert.equal(raw.tables.length, 2, 'expected exactly two ranking tables');
  const snapshot = {
    schema_version: 1, source_url: SOURCE, source_date: match.slice(1).join('-'), unit: UNIT,
    fetched_at: fetchedAt.toISOString(), buy_over: parseList(raw.tables[0], '買超'),
    sell_over: parseList(raw.tables[1], '賣超')
  };
  return { ...snapshot, content_sha256: contentHash(snapshot) };
}
export function validate(snapshot) {
  assert.equal(snapshot.content_sha256, contentHash(snapshot), 'content hash mismatch');
  return snapshot;
}
function atomicWrite(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + '.' + process.pid + '.tmp';
  try { fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n', { flag: 'wx' }); fs.renameSync(tmp, file); }
  finally { fs.rmSync(tmp, { force: true }); }
}
export function publish(candidate, folder = OUTPUT) {
  validate(candidate);
  const file = path.join(folder, candidate.source_date.replaceAll('-', '') + '.json');
  if (fs.existsSync(file)) {
    // An invalid existing file is kept for inspection rather than silently replaced.
    const old = validate(JSON.parse(fs.readFileSync(file, 'utf8')));
    assert.equal(old.source_date, candidate.source_date, 'existing file date mismatch');
    if (old.fetched_at > candidate.fetched_at) return { status: 'STALE', file };
    if (old.content_sha256 === candidate.content_sha256) return { status: 'UNCHANGED', file };
    assert(old.fetched_at < candidate.fetched_at, 'conflicting observation at same timestamp');
    atomicWrite(file, candidate);
    return { status: 'UPDATED', file };
  }
  atomicWrite(file, candidate);
  return { status: 'ADDED', file };
}
class TransientError extends Error {}
export async function crawl() {
  const { chromium } = await import('playwright');
  for (let attempt = 1; attempt <= 3; attempt++) {
    let browser;
    try {
      browser = await chromium.launch({ headless: true });
      const page = await browser.newPage();
      const response = await page.goto(SOURCE, { waitUntil: 'domcontentloaded', timeout: 30000 }).catch(e => {
        if (/TimeoutError|net::ERR_(?:CONNECTION|TIMED_OUT|NAME_NOT_RESOLVED)/.test(e.name + ' ' + e.message)) throw new TransientError(e.message);
        throw e;
      });
      assert(response, 'no HTTP response');
      const status = response.status();
      if ([500, 502, 503, 504].includes(status)) throw new TransientError('HTTP ' + status);
      assert.equal(status, 200, 'HTTP status rejected; no retry for access/rate restrictions');
      assert.equal(page.url(), SOURCE, 'unexpected redirect');
      await page.locator('tr#oScrollHead div.t11').waitFor({ state: 'visible', timeout: 15000 });
      const raw = await extract(page);
      return parse(raw, new Date());
    } catch (e) {
      if (!(e instanceof TransientError) || attempt === 3) throw e;
      console.warn('Transient request failure, attempt ' + attempt + '/3: ' + e.message);
    } finally { if (browser) await browser.close(); }
    await delay(attempt * 5000);
  }
}
async function main() {
  const [command, file] = process.argv.slice(2);
  assert(file && ['--crawl', '--publish'].includes(command), 'usage: --crawl|--publish candidate.json');
  if (command === '--crawl') {
    const snapshot = await crawl();
    atomicWrite(file, snapshot);
    console.log('VALIDATED ' + snapshot.source_date + ' buy=30 sell=30 sha256=' + snapshot.content_sha256);
  } else {
    const candidate = JSON.parse(fs.readFileSync(file, 'utf8'));
    const result = publish(candidate);
    console.log(result.status + ' ' + result.file + ' sha256=' + candidate.content_sha256);
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch(e => { console.error(e); process.exitCode = 1; });
}
