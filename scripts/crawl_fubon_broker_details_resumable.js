#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT_DIR = path.join(__dirname, '..');
const CRAWLER = path.join(__dirname, 'crawl_fubon_broker_details.js');
const DEFAULT_OUTPUT_DIR = path.join(ROOT_DIR, 'data_fubon_broker_details');
const DEFAULT_ROUNDS = 3;

function getArg(args, flag) {
    const index = args.indexOf(flag);
    return index >= 0 ? args[index + 1] : null;
}

function normalizeDate(value) {
    if (!value) return '';
    const match = String(value).match(/^(\d{4})[-/]?(\d{2})[-/]?(\d{2})$/);
    if (!match) return '';
    return `${match[1]}-${match[2]}-${match[3]}`;
}

function taipeiToday() {
    return new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Taipei',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit'
    }).format(new Date());
}

function dateRange(start, end) {
    const dates = [];
    const cursor = new Date(`${start}T00:00:00Z`);
    const last = new Date(`${end}T00:00:00Z`);
    while (cursor <= last) {
        dates.push(cursor.toISOString().slice(0, 10));
        cursor.setUTCDate(cursor.getUTCDate() + 1);
    }
    return dates;
}

function resolveTargetDates(args) {
    const single = normalizeDate(getArg(args, '--date'));
    if (single) return [single];
    const start = normalizeDate(getArg(args, '--start'));
    let endValue = getArg(args, '--end');
    if (endValue === 'yesterday') {
        const date = new Date(`${taipeiToday()}T00:00:00Z`);
        date.setUTCDate(date.getUTCDate() - 1);
        endValue = date.toISOString().slice(0, 10);
    }
    const end = normalizeDate(endValue);
    if (start || end) return dateRange(start || end, end || start);
    return [taipeiToday()];
}

function outputPath(outputDir, isoDate) {
    return path.join(outputDir, `fubon_${isoDate.replaceAll('-', '')}_券商分點進出明細.json`);
}

function normalizePendingItem(item, kind, now) {
    return {
        ...item,
        status: 'pending',
        kind: item.kind || kind,
        attempts: Number(item.attempts || 0) + 1,
        firstSeenAt: item.firstSeenAt || now,
        lastAttemptAt: now
    };
}

function collectRetrySource(sourceByCode, item, defaultKind) {
    if (!item?.code) return;
    const previous = sourceByCode.get(item.code);
    sourceByCode.set(item.code, {
        ...previous,
        ...item,
        kind: item.kind || previous?.kind || defaultKind,
        attempts: Math.max(Number(previous?.attempts || 0), Number(item.attempts || 0)),
        firstSeenAt: previous?.firstSeenAt || item.firstSeenAt
    });
}

function migratePayloadToRetryQueue(
    payload,
    now = new Date().toISOString(),
    { finalizeUnavailable = false } = {}
) {
    if (!payload || typeof payload !== 'object') return { changed: false, pendingCount: 0 };

    const sourceByCode = new Map();
    for (const item of payload.pendingStocks || []) {
        collectRetrySource(sourceByCode, item, item.kind || 'failed');
    }
    for (const item of payload.unavailableStocks || []) {
        collectRetrySource(sourceByCode, item, 'unavailable');
    }
    for (const item of payload.failedStocks || []) {
        collectRetrySource(sourceByCode, item, item.kind || 'failed');
    }

    const pendingByCode = new Map();
    const unavailableByCode = new Map();
    for (const [code, item] of sourceByCode) {
        const normalized = normalizePendingItem(item, item.kind || 'failed', now);
        if (normalized.officialEvidence || (normalized.kind === 'unavailable' && finalizeUnavailable)) {
            unavailableByCode.set(code, { ...normalized, status: 'unavailable' });
        } else {
            pendingByCode.set(code, normalized);
        }
    }

    // Successful stocks must never remain in a retry or unavailable queue.
    for (const code of Object.keys(payload.stocks || {})) {
        pendingByCode.delete(code);
        unavailableByCode.delete(code);
    }

    const pendingStocks = [...pendingByCode.values()].sort((a, b) =>
        a.code.localeCompare(b.code, 'en', { numeric: true })
    );
    const unavailableStocks = [...unavailableByCode.values()].sort((a, b) =>
        a.code.localeCompare(b.code, 'en', { numeric: true })
    );
    const before = JSON.stringify({
        complete: payload.complete,
        unavailableStocks: payload.unavailableStocks,
        failedStocks: payload.failedStocks,
        pendingStocks: payload.pendingStocks,
        pendingStockCount: payload.pendingStockCount
    });

    payload.pendingStocks = pendingStocks;
    payload.pendingStockCount = pendingStocks.length;
    // The legacy crawler retries failedStocks but treats unavailableStocks as accounted for.
    payload.failedStocks = pendingStocks.map(item => ({ ...item }));
    payload.failedStockCount = pendingStocks.length;
    payload.unavailableStocks = unavailableStocks;
    payload.unavailableStockCount = unavailableStocks.length;
    payload.successfulStockCount = Object.keys(payload.stocks || {}).length;
    payload.complete = pendingStocks.length === 0
        && payload.successfulStockCount + unavailableStocks.length
            === payload.stockUniverse?.expectedStockCount;
    payload.generatedAt = now;

    const after = JSON.stringify({
        complete: payload.complete,
        unavailableStocks: payload.unavailableStocks,
        failedStocks: payload.failedStocks,
        pendingStocks: payload.pendingStocks,
        pendingStockCount: payload.pendingStockCount
    });
    return { changed: before !== after, pendingCount: pendingStocks.length };
}

function migrateFile(filePath, options = {}) {
    if (!fs.existsSync(filePath)) return { filePath, exists: false, pendingCount: 0 };
    const payload = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    const result = migratePayloadToRetryQueue(payload, new Date().toISOString(), options);
    if (result.changed) {
        const temporary = `${filePath}.tmp-${process.pid}`;
        fs.writeFileSync(temporary, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
        fs.renameSync(temporary, filePath);
    }
    return { filePath, exists: true, ...result };
}

function runCrawler(args) {
    return spawnSync(process.execPath, [CRAWLER, ...args], {
        cwd: ROOT_DIR,
        encoding: 'utf8',
        stdio: 'inherit'
    }).status ?? 1;
}

function removeFlag(args, flag) {
    return args.filter(value => value !== flag);
}

function main() {
    const args = process.argv.slice(2);
    if (args.includes('--check-only') || args.includes('--dry-run') || args.includes('--help') || args.includes('-h')) {
        process.exitCode = runCrawler(args);
        return;
    }

    const outputDir = path.resolve(getArg(args, '--output-dir') || DEFAULT_OUTPUT_DIR);
    const targetDates = resolveTargetDates(args);
    let roundArgs = [...args];
    let finalPending = 0;
    let lastStatus = 0;

    for (let round = 1; round <= DEFAULT_ROUNDS; round += 1) {
        console.log(`\n🔁 Fubon Broker Details retry round ${round}/${DEFAULT_ROUNDS}`);

        // Before every round, convert unavailable entries to retryable failures.
        for (const date of targetDates) migrateFile(outputPath(outputDir, date));

        lastStatus = runCrawler(roundArgs);
        if (lastStatus === 4) {
            console.error('Durable checkpoint failed validation or persistence; stop without additional source requests.');
            process.exitCode = 4;
            return;
        }
        if (lastStatus === 3) {
            console.error('Provider access denied/rate limited/unavailable; stop without retry.');
            process.exitCode = 3;
            return;
        }
        finalPending = 0;
        for (const date of targetDates) {
            const result = migrateFile(outputPath(outputDir, date), {
                // After all retry rounds, a stable no-data response is terminal and accounted for.
                finalizeUnavailable: round === DEFAULT_ROUNDS
            });
            finalPending += result.pendingCount;
        }

        console.log(`🔁 Round ${round} remaining pending stocks: ${finalPending}`);
        if (finalPending === 0 && lastStatus === 0) break;

        // Force is only appropriate for the first round. Later rounds must preserve successes.
        roundArgs = removeFlag(roundArgs, '--force');
    }

    if (finalPending > 0 || lastStatus !== 0) {
        console.error(`❌ Fubon Broker Details still has ${finalPending} pending stocks after ${DEFAULT_ROUNDS} rounds.`);
        process.exitCode = 2;
    }
}

if (require.main === module) {
    try {
        main();
    } catch (error) {
        console.error(`❌ ${error.stack || error.message}`);
        process.exitCode = 1;
    }
}

module.exports = {
    migratePayloadToRetryQueue,
    normalizeDate,
    resolveTargetDates
};
