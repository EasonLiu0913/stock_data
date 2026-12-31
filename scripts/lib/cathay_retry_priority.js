'use strict';
// Operational ordering only. These observations do not attest market-data completeness.
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '../..');
const REPOSITORY_DIR = path.join(ROOT, 'data_fubon_broker_details', '.retry-priority');
const NAME = /^(\d{8})-(\d+)-(\d+)\.json$/;
const CODE = /^[A-Z0-9]{4,12}$/;

function compactDate(date) {
    const d = String(date).replaceAll('-', '');
    if (!/^\d{8}$/.test(d)) throw Error('Invalid observation date');
    const iso = d.replace(/^(....)(..)(..)$/, '$1-$2-$3');
    if (new Date(iso + 'T00:00:00Z').toISOString().slice(0, 10) !== iso) throw Error('Invalid observation date');
    return d;
}
function codeList(codes) {
    return [...new Set(codes)].filter(c => typeof c === 'string' && CODE.test(c)).sort();
}
function observation(payload, runId, attempt, now = new Date().toISOString()) {
    const date = compactDate(payload.date);
    if (!/^\d+$/.test(String(runId)) || !/^\d+$/.test(String(attempt))) throw Error('Invalid run provenance');
    const succeeded = codeList(Object.keys(payload.stocks || {}));
    const ok = new Set(succeeded);
    const failed = codeList((payload.failedStocks || []).map(s => s.code)).filter(c => !ok.has(c));
    return {schema_version: 1, date, run_id: String(runId), run_attempt: String(attempt), observed_at: now,
        successful_codes: succeeded, failed_codes: failed};
}
function writeObservation(payload, env = process.env) {
    const dir = env.CATHAY_RETRY_OBSERVATIONS_DIR;
    if (!dir) return null; // local/manual runs have no publishing side effects
    const record = observation(payload, env.GITHUB_RUN_ID, env.GITHUB_RUN_ATTEMPT || '1');
    fs.mkdirSync(dir, {recursive: true});
    const dest = path.join(dir, `${record.date}-${record.run_id}-${record.run_attempt}.json`);
    const tmp = dest + '.tmp-' + process.pid;
    fs.writeFileSync(tmp, JSON.stringify(record, null, 2) + '\n');
    fs.renameSync(tmp, dest);
    return record;
}
function validateReceipt(receipt, name) {
    const m = NAME.exec(name);
    if (!m || receipt?.schema_version !== 1 || receipt.date !== m[1] ||
        receipt.run_id !== m[2] || receipt.run_attempt !== m[3] ||
        !Number.isFinite(Date.parse(receipt.observed_at))) throw Error('Invalid observation provenance: ' + name);
    compactDate(receipt.date);
    for (const list of [receipt.failed_codes, receipt.successful_codes]) {
        if (!Array.isArray(list) || list.some(c => typeof c !== 'string' || !CODE.test(c)) ||
            new Set(list).size !== list.length) throw Error('Invalid stock codes: ' + name);
    }
    const s = new Set(receipt.successful_codes);
    if (receipt.failed_codes.some(c => s.has(c))) throw Error('Conflicting stock result: ' + name);
    return receipt;
}
function loadPrioritySet(isoDate, dirs = [REPOSITORY_DIR, process.env.CATHAY_RETRY_OBSERVATIONS_DIR], warn = console.warn) {
    const target = compactDate(isoDate);
    const byFile = new Map();
    for (const dir of dirs) {
        if (!dir || !fs.existsSync(dir)) continue;
        for (const name of fs.readdirSync(dir)) {
            const m = NAME.exec(name);
            // Use only previous trading dates; historical replay never reads future-date receipts.
            if (!m || m[1] >= target) continue;
            try {
                byFile.set(name, validateReceipt(JSON.parse(fs.readFileSync(path.join(dir,name),'utf8')), name));
            } catch (error) { warn('Cathay retry priority receipt ignored: ' + error.message); }
        }
    }
    const records = [...byFile.values()].sort((a,b) => a.date.localeCompare(b.date) ||
        a.observed_at.localeCompare(b.observed_at) || a.run_id.localeCompare(b.run_id,'en',{numeric:true}) ||
        a.run_attempt.localeCompare(b.run_attempt,'en',{numeric:true}));
    const byDate = new Map();
    for (const record of records) {
        if (!byDate.has(record.date)) byDate.set(record.date, {failed: new Set(), succeeded: new Set()});
        const d = byDate.get(record.date);
        for (const c of record.failed_codes) d.failed.add(c);
        for (const c of record.successful_codes) d.succeeded.add(c);
    }
    const pending = new Set();
    for (const d of byDate.values()) {
        for (const c of d.failed) pending.add(c);
        // A verified success on the same trading date is sufficient. A redundant failed
        // run cannot turn already available data into an unresolved failure.
        for (const c of d.succeeded) pending.delete(c);
    }
    return pending;
}
function partitionStocks(stocks, priority) {
    const ordinary = [], deferred = [];
    for (const stock of stocks) (priority.has(stock.code) ? deferred : ordinary).push(stock);
    return {ordinary, deferred};
}
function selectProbe(stocks, priority, traded, hasVerifiedCathay) {
    if (hasVerifiedCathay) return null;
    const {ordinary, deferred} = partitionStocks(stocks, priority);
    return ordinary.find(stock => stock.code === '2330' && traded(stock))
        || ordinary.find(traded) || deferred.find(traded) || null;
}
function planBatches(stocks, priority, size) {
    if (!Number.isSafeInteger(size) || size < 1) throw Error('Invalid batch size');
    const groups = partitionStocks(stocks, priority);
    const result = [];
    let offset = 0;
    for (const [group, rows] of Object.entries(groups)) {
        for (let i = 0; i < rows.length; i += size) {
            const batch = rows.slice(i, i + size);
            result.push({group, stocks: batch, start: offset + 1, end: offset + batch.length});
            offset += batch.length;
        }
    }
    return result;
}
module.exports = { REPOSITORY_DIR, observation, validateReceipt, writeObservation, loadPrioritySet, partitionStocks, selectProbe, planBatches };
