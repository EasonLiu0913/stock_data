'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { normalizeIsoDate, resolveForecastDates } = require('./resolve_forecast_dates');
const {
  BROKER_BRANCH_DETAIL_LIMIT,
  normalizeInstitutionalSource,
  normalizeBrokerSource,
  validateNormalized
} = require('./backfill_normalized_data');

const ROOT = path.resolve(__dirname, '..');

function compactDate(value) {
  const iso = normalizeIsoDate(value);
  if (iso) return iso.replaceAll('-', '');
  const compact = String(value || '').replace(/[^\d]/g, '');
  return /^\d{8}$/.test(compact) ? compact : '';
}

function readAndVerify(file) {
  const buffer = fs.readFileSync(file);
  if (!buffer.length) throw new Error(`empty file: ${path.relative(ROOT, file)}`);
  let data;
  try {
    data = JSON.parse(buffer.toString('utf8'));
  } catch (error) {
    throw new Error(`invalid JSON: ${path.relative(ROOT, file)}: ${error.message}`);
  }
  return {
    data,
    bytes: buffer.length,
    sha256: crypto.createHash('sha256').update(buffer).digest('hex')
  };
}

// Allow only explicitly documented unavailable broker reference rows.
// Never waive numeric, schema, count or date validation errors.
function brokerQuality(source, stocks, date) {
  const expected = source?.stockUniverse?.expectedStockCount;
  const available = Object.keys(stocks);
  const raw = Object.keys(source?.stocks || {});
  const unavailable = source?.unavailableStocks;
  const iso = date.slice(0,4)+'-'+date.slice(4,6)+'-'+date.slice(6);
  if (source?.date !== iso || source?.complete !== true ||
      !Number.isSafeInteger(expected) || expected <= 0 ||
      source.successfulStockCount !== raw.length ||
      source.failedStockCount !== 0 ||
      !Array.isArray(source.failedStocks) || source.failedStocks.length !== 0 ||
      !Array.isArray(unavailable) || unavailable.length !== source.unavailableStockCount ||
      raw.length + unavailable.length !== expected ||
      available.length !== raw.length || available.some(code=>!Object.hasOwn(source.stocks,code)) ||
      available.length < 100 || available.length / expected < 0.70) {
    throw new Error('Broker source quality blocked: invalid coverage, date or source accounting');
  }
  const missing = new Set();
  const unavailableEvidence = [];
  const nextCalendarDay = new Date(Date.parse(iso+'T00:00:00Z')+86400000).toISOString().slice(0,10);
  const references = new Set(['1101','1102','3231','2330','2317','2454']);
  for (const item of unavailable) {
    const code = String(item?.code || '');
    const exactNoRows = item?.pageDate === iso && item?.reason === '該日沒有可列出的買賣超分點';
    // A crawler may advance its empty page header after midnight. This is
    // evidence of missing requested-day data, NOT a valid next-day observation.
    const rolledEmptyPage = item?.pageDate === nextCalendarDay &&
      item?.reason === '該日期無分點資料' && item?.kind === 'unavailable' &&
      item?.attempts >= 5 && !references.has(code);
    if (!/^\d{4,6}[A-Z]?$/.test(code) || missing.has(code) ||
        Object.hasOwn(source.stocks,code) || item.status !== 'unavailable' ||
        item.requestedDate !== iso || (!exactNoRows && !rolledEmptyPage) ||
        !Number.isSafeInteger(item.attempts) || item.attempts < 1) {
      throw new Error('Broker source quality blocked: unexplained unavailable row '+code);
    }
    missing.add(code);
    unavailableEvidence.push({
      code, requested_date:iso, page_date:item.pageDate, reason:item.reason,
      attempts:item.attempts, classification:exactNoRows?'documented_empty':'rolled_empty_page_unknown',
      requested_day_empty_confirmed:exactNoRows, usable_as_observed_trade_data:false
    });
  }
  return {
    status: missing.size ? 'PARTIAL' : 'COMPLETE',
    expected_records: expected, available_records: available.length,
    coverage: available.length / expected,
    missing_codes: [...missing].sort(),
    missing_reference_codes: ['1101','1102','3231','2330','2317','2454'].filter(code=>missing.has(code)),
    unavailable_evidence: unavailableEvidence,
    classification_policy: 'broker_missing_evidence_v1',
    unknown_missing_codes: unavailableEvidence.filter(item=>!item.requested_day_empty_confirmed).map(item=>item.code).sort(),
    missing_values_are_zero: false
  };
}
function validateForecastNormalized(type,payload,date,quality=null) {
  const errors=validateNormalized(type,payload,date);
  if(type!=='broker'||quality?.status!=='PARTIAL')return errors;
  const allowed=new Set(quality.missing_codes.map(code=>'reference stock missing: '+code));
  return errors.filter(error=>!allowed.has(error));
}

function writeNormalized(file, payload, type, date, quality = null) {
  const errors = validateForecastNormalized(type, payload, date, quality);
  if (errors.length) throw new Error(`${type} normalized validation failed: ${errors.join('; ')}`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
}

function main() {
  const date = compactDate(process.env.FORECAST_BASE_DATE)
    || resolveForecastDates().base_trade_date_compact;
  const institutionalPath = path.join(
    ROOT,
    'data_twse_institutional_investors',
    `${date}_twse_institutional_investors.json`
  );
  const brokerPath = path.join(
    ROOT,
    'data_fubon_broker_details',
    `fubon_${date}_券商分點進出明細.json`
  );
  const normalizedInstitutionalPath = path.join(
    ROOT,
    'data_normalized',
    'institutional_investors',
    `${date}.json`
  );
  const normalizedBrokerPath = path.join(
    ROOT,
    'data_normalized',
    'broker_details',
    `${date}.json`
  );
  const reportPath = path.join(ROOT, '.forecast-input-validation.json');

  const institutional = readAndVerify(institutionalPath);
  const broker = readAndVerify(brokerPath);
  const parsedInstitutional = normalizeInstitutionalSource(institutional.data);
  const parsedBroker = normalizeBrokerSource(broker.data);
  const quality = brokerQuality(broker.data, parsedBroker, date);
  const generatedAt = new Date().toISOString();

  const institutionalPayload = {
    schemaVersion: 1,
    generated_at: generatedAt,
    source_file: path.relative(ROOT, institutionalPath).replaceAll(path.sep, '/'),
    source_sha256: institutional.sha256,
    date,
    unit: '股',
    stocks: parsedInstitutional
  };
  const brokerPayload = {
    schemaVersion: 4,
    generated_at: generatedAt,
    source_file: path.relative(ROOT, brokerPath).replaceAll(path.sep, '/'),
    source_sha256: broker.sha256,
    date,
    source_unit: broker.data.unit ?? '張',
    normalized_unit: '股',
    branch_detail_limit: BROKER_BRANCH_DETAIL_LIMIT,
    concentration_scope: 'sum_of_source_ranked_branches',
    stocks: parsedBroker,
    data_quality: quality
  };

  writeNormalized(normalizedInstitutionalPath, institutionalPayload, 'institutional', date);
  writeNormalized(normalizedBrokerPath, brokerPayload, 'broker', date, quality);

  const report = {
    checked_at: generatedAt,
    base_date: date,
    source_files_mutated: false,
    data_quality: quality,
    source_commit: process.env.GITHUB_SHA ?? null,
    files: {
      institutional: {
        path: path.relative(ROOT, institutionalPath),
        normalized_path: path.relative(ROOT, normalizedInstitutionalPath),
        bytes: institutional.bytes,
        sha256: institutional.sha256,
        source_records: institutional.data.data.length,
        parsed_records: Object.keys(parsedInstitutional).length,
        schema_version: institutionalPayload.schemaVersion
      },
      broker: {
        path: path.relative(ROOT, brokerPath),
        normalized_path: path.relative(ROOT, normalizedBrokerPath),
        bytes: broker.bytes,
        sha256: broker.sha256,
        expected_records: broker.data.stockUniverse?.expectedStockCount ?? null,
        source_records: Object.keys(broker.data.stocks).length,
        parsed_records: Object.keys(parsedBroker).length,
        schema_version: brokerPayload.schemaVersion
      }
    },
    assertions: ['1101', '1102', '3231']
  };
  fs.writeFileSync(reportPath, JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report));
}

if (require.main === module) main();

module.exports = { compactDate, readAndVerify, writeNormalized, brokerQuality, validateForecastNormalized, main };
