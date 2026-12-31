#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const crypto = require('node:crypto');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const retryPriority = require('./lib/cathay_retry_priority');
const checkpoint = require('./lib/cathay_checkpoint');

const ROOT_DIR = path.resolve(__dirname, '..');
const DEFAULT_FINAL_OUTPUT_DIR = path.join(ROOT_DIR, 'data_fubon_broker_details');
const DEFAULT_CRAWLER = path.join(__dirname, 'crawl_fubon_broker_details_resumable.js');
const INTERNAL_VALUE_FLAGS = new Set(['--final-output-dir', '--work-root', '--crawler']);
const DATE_FLAGS = new Set(['--date', '--start', '--end', '--max-dates', '--output-dir']);

function getArg(args, flag) {
  const index = args.indexOf(flag);
  return index >= 0 ? args[index + 1] : null;
}

function normalizeDate(value) {
  const match = String(value || '').match(/^(\d{4})[-/]?(\d{2})[-/]?(\d{2})$/);
  if (!match) throw new Error('--date 必須使用 YYYYMMDD 或 YYYY-MM-DD');
  const isoDate = `${match[1]}-${match[2]}-${match[3]}`;
  const parsed = new Date(`${isoDate}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== isoDate) {
    throw new Error(`日期不存在：${value}`);
  }
  return isoDate;
}

function outputFilename(isoDate) {
  return `fubon_${isoDate.replaceAll('-', '')}_券商分點進出明細.json`;
}

function validateCompletePayload(payload, isoDate) {
  const errors = [];
  const successCount = Object.keys(payload?.stocks || {}).length;
  const unavailableCount = Array.isArray(payload?.unavailableStocks) ? payload.unavailableStocks.length : 0;
  if (payload?.complete !== true) errors.push('complete 不是 true');
  if (payload?.date !== isoDate) errors.push(`date 不符：${payload?.date}`);
  if (successCount === 0) errors.push('successful stocks 為 0，疑似休市日或來源整批失效');
  if (Number(payload?.failedStockCount || 0) !== 0) errors.push('failedStockCount 不是 0');
  if (Array.isArray(payload?.failedStocks) && payload.failedStocks.length > 0) errors.push('failedStocks 仍有資料');
  if (Number(payload?.successfulStockCount) !== successCount) errors.push('successfulStockCount 不符');
  if (Number(payload?.unavailableStockCount) !== unavailableCount) errors.push('unavailableStockCount 不符');
  if (Number(payload?.stockUniverse?.expectedStockCount) !== successCount + unavailableCount) {
    errors.push('股票母體未完整交代');
  }
  if (payload?.sourceProviders) {
    const host = {fubon:'fubon-ebrokerdj.fbs.com.tw',cathay:'djinfo.cathaysec.com.tw'};
    const counts = {};
    for (const [code,stock] of Object.entries(payload.stocks || {})) {
      const provider = stock.sourceProvider;
      counts[provider] = (counts[provider] || 0) + 1;
      try {
        const u = new URL(stock.sourceUrl);
        if (!host[provider] || u.hostname !== host[provider] || u.protocol !== 'https:' ||
          u.searchParams.get('a') !== code || u.searchParams.get('e') !== isoDate || u.searchParams.get('f') !== isoDate ||
          stock.date !== isoDate || stock.stockCode !== code) throw new Error('source evidence mismatch');
      } catch { errors.push('分點來源證據不符：' + code); }
    }
    if (Object.keys(counts).length !== Object.keys(payload.sourceProviders).length ||
      Object.keys(counts).some(k=>counts[k]!==payload.sourceProviders[k])) errors.push('來源計數不符');
    const evidenceHash = new Map();
    for (const row of payload.unavailableStocks || []) {
      const e = row.officialEvidence;
      if (!e || e.stockCode !== row.code || e.date !== isoDate || !/^[a-f0-9]{64}$/.test(e.sha256) ||
        (e.listedInReport === true ? e.volumeShares !== 0 : e.listedInReport !== false || e.volumeShares !== null)) {
        errors.push('官方無交易證據不符：' + row.code);
      } else {
        const expected = 'data_twse_mi_index/' + isoDate.replaceAll('-', '') + '_twse_mi_index.json';
        if (e.path !== expected) errors.push('官方無交易證據路徑不符：' + row.code);
        else {
          if (!evidenceHash.has(expected)) {
            try { evidenceHash.set(expected, crypto.createHash('sha256').update(fs.readFileSync(path.join(ROOT_DIR, expected))).digest('hex')); }
            catch { evidenceHash.set(expected,null); }
          }
          if (evidenceHash.get(expected) !== e.sha256) errors.push('官方無交易證據雜湊不符：' + row.code);
        }
      }
    }
  }
  return errors;
}

function publishAtomically(sourceFile, destinationFile, isoDate) {
  const payload = JSON.parse(fs.readFileSync(sourceFile, 'utf8'));
  const errors = validateCompletePayload(payload, isoDate);
  if (errors.length) throw new Error(`拒絕發布未完成檔案：${errors.join('；')}`);
  fs.mkdirSync(path.dirname(destinationFile), { recursive: true });
  const temporary = `${destinationFile}.tmp-${process.pid}`;
  fs.copyFileSync(sourceFile, temporary);
  fs.renameSync(temporary, destinationFile);
  return destinationFile;
}

function passThroughArgs(args) {
  const output = [];
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (INTERNAL_VALUE_FLAGS.has(arg) || DATE_FLAGS.has(arg)) {
      index += 1;
      continue;
    }
    output.push(arg);
  }
  return output;
}

function run(command, args) {
  const result = spawnSync(process.execPath, [command, ...args], {
    cwd: ROOT_DIR,
    encoding: 'utf8',
    stdio: 'inherit'
  });
  return result.status ?? 1;
}

function main(argv = process.argv.slice(2)) {
  const isoDate = normalizeDate(getArg(argv, '--date'));
  const finalOutputDir = path.resolve(getArg(argv, '--final-output-dir') || DEFAULT_FINAL_OUTPUT_DIR);
  const workRoot = path.resolve(getArg(argv, '--work-root') || path.join(process.env.RUNNER_TEMP || os.tmpdir(), 'fubon-broker-details'));
  const crawler = path.resolve(getArg(argv, '--crawler') || DEFAULT_CRAWLER);
  const workDir = path.join(workRoot, isoDate.replaceAll('-', ''));
  const filename = outputFilename(isoDate);
  const sourceFile = path.join(workDir, filename);
  const destinationFile = path.join(finalOutputDir, filename);
  const crawlerArgs = [
    ...passThroughArgs(argv),
    '--date', isoDate,
    '--output-dir', workDir
  ];

  if (!argv.includes('--force') && fs.existsSync(destinationFile)) {
    let existing;
    try { existing = JSON.parse(fs.readFileSync(destinationFile, 'utf8')); }
    catch { /* Invalid JSON is treated as an incomplete official file. */ }
    if (existing && validateCompletePayload(existing, isoDate).length === 0) {
      retryPriority.writeObservation(existing);
      console.log(`⏭️  ${isoDate} 正式檔已完整，跳過重新下載`);
      return 0;
    }
    fs.rmSync(destinationFile, { force: true });
    console.warn(`🧹 ${isoDate} 移除本機正式資料夾中的未完成檔案`);
  }

  fs.rmSync(workDir, { recursive: true, force: true });
  fs.mkdirSync(workDir, { recursive: true });
  checkpoint.restore({isoDate,workDir,filePath:sourceFile,force:argv.includes('--force')});

  console.log(`🧪 ${isoDate} 將先抓到臨時目錄：${workDir}`);
  const crawlStatus = run(crawler, crawlerArgs);
  if (crawlStatus !== 0) {
    fs.rmSync(workDir, { recursive: true, force: true });
    console.error(`❌ ${isoDate} 未完整完成，不發布正式檔案（crawler exit ${crawlStatus}）`);
    return crawlStatus;
  }

  const verifyStatus = run(crawler, ['--date', isoDate, '--output-dir', workDir, '--check-only']);
  if (verifyStatus !== 0 || !fs.existsSync(sourceFile)) {
    fs.rmSync(workDir, { recursive: true, force: true });
    console.error(`❌ ${isoDate} 驗證失敗，不發布正式檔案（verify exit ${verifyStatus}）`);
    return verifyStatus || 2;
  }

  publishAtomically(sourceFile, destinationFile, isoDate);
  fs.rmSync(workDir, { recursive: true, force: true });
  console.log(`✅ ${isoDate} 完整驗證後已發布：${destinationFile}`);
  return 0;
}

if (require.main === module) {
  try {
    process.exitCode = main();
  } catch (error) {
    console.error(`❌ ${error.stack || error.message}`);
    process.exitCode = 1;
  }
}

module.exports = {
  normalizeDate,
  outputFilename,
  passThroughArgs,
  publishAtomically,
  validateCompletePayload
};
