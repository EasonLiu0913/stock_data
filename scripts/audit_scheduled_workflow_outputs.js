#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const {
  addDays,
  loadHolidaySet,
  previousTradingDate,
} = require('./resolve_forecast_dates');

const ctbc = require('./lib/ctbc_00406a_acceptance');
const corp = require('./lib/twse_corporate_actions');
const officialRank = require('./build_twse_ranking');
const moneyRank = require('./crawl_moneydj_rankings');
const ROOT = path.resolve(__dirname, '..');
const DATE_RE = /^20\d{6}$/;
const SELF_WORKFLOW = 'audit-scheduled-workflow-outputs.yml';

function parseArgs(argv = process.argv.slice(2)) {
  const args = new Map();
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token.startsWith('--')) continue;
    const key = token.slice(2);
    const next = argv[i + 1];
    if (!next || next.startsWith('--')) args.set(key, true);
    else { args.set(key, next); i += 1; }
  }
  return args;
}

function taipeiDate(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Taipei',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const map = Object.fromEntries(parts.map((p) => [p.type, p.value]));
  return `${map.year}-${map.month}-${map.day}`;
}

function compact(iso) {
  return String(iso).replaceAll('-', '');
}

function iso(compactDate) {
  if (!DATE_RE.test(String(compactDate))) throw new Error(`Invalid compact date: ${compactDate}`);
  return `${compactDate.slice(0, 4)}-${compactDate.slice(4, 6)}-${compactDate.slice(6, 8)}`;
}

function resolveAuditDates({ now = new Date(), auditDate = '', holidays = loadHolidaySet() } = {}) {
  const auditIso = auditDate ? iso(String(auditDate).replace(/[^0-9]/g, '')) : taipeiDate(now);
  const targetIso = previousTradingDate(auditIso, holidays, false);
  return {
    audit_date: compact(auditIso),
    target_trade_date: compact(targetIso),
    target_trade_date_iso: targetIso,
  };
}

function exists(rel) {
  return fs.existsSync(path.join(ROOT, rel));
}

function readJson(rel) {
  try {
    return JSON.parse(fs.readFileSync(path.join(ROOT, rel), 'utf8'));
  } catch {
    return null;
  }
}

function listFiles(rel) {
  const abs = path.join(ROOT, rel);
  if (!fs.existsSync(abs) || !fs.statSync(abs).isDirectory()) return [];
  return fs.readdirSync(abs, { withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => entry.name);
}

function listDirectories(rel) {
  const abs = path.join(ROOT, rel);
  if (!fs.existsSync(abs) || !fs.statSync(abs).isDirectory()) return [];
  return fs.readdirSync(abs, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name);
}

function previousMonth(compactDate) {
  const d = new Date(Date.UTC(
    Number(compactDate.slice(0, 4)),
    Number(compactDate.slice(4, 6)) - 1,
    1,
  ));
  d.setUTCMonth(d.getUTCMonth() - 1);
  return `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

function scheduledWorkflowFiles() {
  const workflowDir = path.join(ROOT, '.github', 'workflows');
  if (!fs.existsSync(workflowDir)) return [];
  return fs.readdirSync(workflowDir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && /\.ya?ml$/i.test(entry.name))
    .filter((entry) => {
      const text = fs.readFileSync(path.join(workflowDir, entry.name), 'utf8');
      return /^\s*schedule\s*:/m.test(text);
    })
    .map((entry) => entry.name)
    .filter((name) => name !== SELF_WORKFLOW)
    .sort();
}

function newestPeriodDirectory(rootRel, pattern) {
  return listDirectories(rootRel).filter((name) => pattern.test(name)).sort().at(-1) || null;
}

function exactRule(workflow, semantic, pathsFn, note = '') {
  return {
    workflow, semantic, note,
    check(ctx) {
      const expected = pathsFn(ctx);
      const missing = expected.filter((p) => !exists(p));
      return {
        expected,
        actual: expected.filter((p) => exists(p)),
        ok: missing.length === 0,
        missing,
      };
    },
  };
}

function prefixFilesRule(workflow, semantic, dir, predicateFn, expectedDescription, note = '') {
  return {
    workflow, semantic, note,
    check(ctx) {
      const files = listFiles(dir).filter((f) => predicateFn(f, ctx));
      return {
        expected: [`${dir}/${expectedDescription(ctx)}`],
        actual: files.map((f) => `${dir}/${f}`),
        ok: files.length > 0,
        missing: files.length ? [] : [`${dir}/${expectedDescription(ctx)}`],
      };
    },
  };
}

function sourceManifestRule(workflow, semantic, manifestRel, latestDateField, latestFileField, fallbackFileFn, note = '') {
  return {
    workflow, semantic, note,
    check(ctx) {
      const manifest = readJson(manifestRel);
      const latestDate = manifest?.[latestDateField] || null;
      const latestFile = manifest?.[latestFileField] || (latestDate ? fallbackFileFn(latestDate) : null);
      const dateOk = DATE_RE.test(String(latestDate || '')) && latestDate <= ctx.target_trade_date;
      const fileOk = Boolean(latestFile) && exists(latestFile);
      return {
        expected: [manifestRel, latestFile || fallbackFileFn('<source-date>')],
        actual: [manifestRel, latestFile].filter(Boolean).filter((p) => exists(p)),
        ok: Boolean(manifest) && dateOk && fileOk,
        missing: [
          ...(!manifest ? [manifestRel] : []),
          ...(manifest && !dateOk ? [`valid source date <= ${ctx.target_trade_date}`] : []),
          ...(manifest && dateOk && !fileOk ? [latestFile] : []),
        ],
        observed_date: latestDate,
      };
    },
  };
}

function rankingExpected(date) {
  const spans = [1,2,3,4,5,10,20,30];
  const names = [];
  for (const owner of ['上市主力', '上市外資']) {
    for (const side of ['買超', '賣超']) {
      for (const span of spans) names.push(`fubon_${date}_${owner}${side}${span}日排行.csv`);
    }
  }
  for (const suffix of ['上市值增排行.csv','上市值縮排行.csv','上市量增排行.csv','上市量縮排行.csv']) {
    names.push(`fubon_${date}_${suffix}`);
  }
  return names.map((name) => `data_fubon/${name}`);
}

function validateTsmcDashboard(payload, targetDate, trackedCodes) {
  const missing = [];
  if (payload?.trading_date !== targetDate) missing.push('dashboard trading_date must equal ' + targetDate);
  const rows = Array.isArray(payload?.stocks) ? payload.stocks : [];
  if (rows.length !== trackedCodes.length || new Set(rows.map(row => row?.code)).size !== trackedCodes.length) missing.push('complete unique tracked stock universe');
  for (const code of trackedCodes) {
    const row = rows.find(stock => stock?.code === code);
    if (!row || row.trading_date !== targetDate || !Number.isFinite(row.close) || row.close <= 0 || !row.source || !row.source_file) missing.push('valid same-date price and provenance for ' + code);
  }
  return missing;
}

function buildRules() {
  return [
    exactRule('analyze-daily-gainers-margin-flow-2200.yml', 'market_date',
      (c) => [`data_daily_gain_over_5/analysis-facts/${c.target_trade_date}.json`]),
    {
      workflow: 'backfill-oversold-rebound-coverage.yml',
      semantic: 'market_date',
      note: 'Coverage workflow is satisfied when all four canonical source datasets contain the target trade date.',
      check(c) {
        const expected = [
          `data_twse_investment_trust/${c.target_trade_date}_twse_investment_trust.json`,
          `data_twse_dealers/${c.target_trade_date}_twse_dealers.json`,
          `data_twse_margin_balance/${c.target_trade_date}_twse_margin_balance.csv`,
          `data_fubon_broker_details/fubon_${c.target_trade_date}_券商分點進出明細.json`,
        ];
        const missing = expected.filter((p) => !exists(p));
        return { expected, actual: expected.filter(exists), ok: missing.length === 0, missing };
      },
    },
    exactRule('build-etf-market-regime-analysis.yml', 'date_independent',
      () => ['public/data/etf-market-regime-analysis/data.json']),
    {
      workflow: 'build-tsmc-equipment-demand-dashboard.yml',
      semantic: 'market_date',
      note: 'Mutable latest dashboard must match the audited trading date and contain all configured tracked stocks with valid prices and provenance.',
      check(c) {
        const file = 'data_prediction_analysis/tsmc-equipment-demand/dashboard.json';
        const payload = readJson(file);
        const codes = require('./build_tsmc_equipment_demand_dashboard_data').STOCKS.map(stock => stock.code);
        const missing = validateTsmcDashboard(payload, c.target_trade_date, codes);
        return { expected: [file], actual: exists(file) ? [file] : [], ok: missing.length === 0, missing, observed_date: payload?.trading_date || null };
      },
    },
    exactRule('build-twse-market-chart.yml', 'date_independent',
      () => ['data_twse_market_chart/market_chart.json']),
    exactRule('calculate-twse-margin-maintenance.yml', 'market_date',
      (c) => [`data_twse_margin_maintenance/${c.target_trade_date}_twse_margin_maintenance.json`]),
    exactRule('crawl-cnn-fear-and-greed.yml', 'source_observation_date',
      (c) => [`data_cnn_fear_and_greed/${c.target_trade_date}/cnn_fear_and_greed.json`],
      'CNN data_date is source-owned but normally matches the completed U.S. market date audited here.'),
    sourceManifestRule('crawl-eia-crude-spot.yml', 'source_observation_date',
      'data_eia_crude_spot/manifest.json', 'latest_date', 'latest_file',
      (d) => `data_eia_crude_spot/${d}/crude_spot.json`,
      'Do not require a folder named after the audit trade date; EIA publishes source observations in weekly batches.'),
    {
      workflow: 'crawl-external-market-indicators.yml',
      semantic: 'market_date',
      check(c) {
        const expected = [
          `data_external_market/${c.target_trade_date}/external_market_indicators.json`,
          `data_market_risk/${c.target_trade_date}/market_risk_snapshot.json`,
        ];
        const missing = expected.filter((p) => !exists(p));
        return { expected, actual: expected.filter(exists), ok: missing.length === 0, missing };
      },
    },
    {
      workflow: 'crawl-finra-margin-debt.yml',
      semantic: 'source_observation_month',
      note: 'FINRA publishes monthly on an unfixed date; allow the prior published month through the collection window, then require the new month next month.',
      check(c) {
        const target = previousMonth(c.audit_date);
        const fallback = previousMonth(target + '01');
        const dir = 'data_finra/margin_statistics';
        const boundary = new Date(`${iso(c.audit_date)}T07:01:00+08:00`);
        const candidates = [target, fallback].map(m => m.slice(0,4) + '-' + m.slice(4));
        const valid = candidates.filter(m => {
          const row = readJson(`${dir}/${m}.json`);
          return row?.reference_month === m && row.unit === 'USD million'
            && Number.isFinite(row.debit_usd_million) && row.debit_usd_million > 0
            && Number.isFinite(Date.parse(row.first_seen_at))
            && Date.parse(row.first_seen_at) <= boundary.getTime();
        });
        return { expected: candidates.map(m => `${dir}/${m}.json`),
          actual: valid.map(m => `${dir}/${m}.json`), ok: valid.length > 0,
          missing: valid.length ? [] : ['valid FINRA monthly observation available by audit time'],
          observed_month: valid[0] || null };
      },
    },
    {
      workflow: 'crawl-finra-monthly-indices.yml',
      semantic: 'source_observation_month',
      note: 'Monthly comparison history is separate from daily external market risk snapshots; allow the preceding completed month during refresh.',
      check(c) {
        const file = 'public/data/finra-margin/monthly-indices.json';
        const data = readJson(file);
        const target = previousMonth(c.audit_date);
        const prior = previousMonth(target + '01');
        const months = [target, prior].map(m => m.slice(0,4) + '-' + m.slice(4));
        const observed = Array.isArray(data?.aligned_months) ? data.aligned_months.filter(m => months.includes(m)).sort().at(-1) : null;
        const symbols = {sp500:'^GSPC',nasdaq100:'^NDX',dow:'^DJI',sox:'^SOX',russell2000:'^RUT'};
        const rows = Object.entries(symbols).map(([key,symbol]) => data?.series?.[key]?.symbol === symbol ? data.series[key].months?.[observed] : null);
        const ok = Boolean(observed) && rows.every(r => Number.isFinite(r?.close) && r.close > 0 && typeof r.market_date === 'string' && r.market_date.startsWith(observed)) && new Set(rows.map(r=>r.market_date)).size===1;
        return {expected:[file],actual:exists(file)?[file]:[],ok,missing:ok?[]:['valid aligned monthly index history'],observed_month:observed||null};
      },
    },
    exactRule('crawl-fubon-broker-details.yml', 'market_date',
      (c) => [`data_fubon_broker_details/fubon_${c.target_trade_date}_券商分點進出明細.json`]),
    {
      workflow: 'crawl-fubon-brokers-trade.yml',
      semantic: 'market_date',
      check(c) {
        const dir = `data_fubon_brokers_trade/${c.target_trade_date}`;
        const ok = exists(dir) && listFiles(dir).length > 0;
        return { expected: [`${dir}/<files>`], actual: ok ? [dir] : [], ok, missing: ok ? [] : [`${dir}/<files>`] };
      },
    },
    prefixFilesRule('crawl-institutional.yml', 'market_date', 'data_fubon',
      (f, c) => f.startsWith(`fubon_${c.target_trade_date}_institutional`),
      (c) => `fubon_${c.target_trade_date}_institutional*.json`),
    exactRule('crawl-market-news.yml', 'market_date',
      (c) => [`data_market_news/${c.target_trade_date}/market_news.json`, `data_market_risk/${c.target_trade_date}/market_risk_snapshot.json`]),
    {
      workflow: 'crawl-moneydj-broker-ranking.yml',
      semantic: 'source_observation_date',
      note: 'MoneyDJ date is source-owned; validate the latest archived observation no later than the audit trading date, not an inferred collection date. This does not attest source freshness.',
      check(c) {
        if (c.audit_date < '20270101') return { expected: [], actual: [], ok: true, missing: [] };
        const dir = 'data_moneydj/broker_ranking';
        const boundary = Date.parse(`${iso(c.audit_date)}T07:01:00+08:00`);
        const files = listFiles(dir).filter(f => /^20\d{6}\.json$/.test(f) && f.slice(0,8) <= c.target_trade_date).sort().reverse();
        const { validate } = require('./crawl_moneydj_broker_ranking.mjs');
        const file = files[0] ? `${dir}/${files[0]}` : null;
        let ok = false;
        if (file) {
          try {
            const row = validate(readJson(file));
            ok = compact(row.source_date) === files[0].slice(0,8) && Date.parse(row.fetched_at) <= boundary;
          } catch { /* invalid or unavailable snapshot */ }
        }
        return { expected: [file || `${dir}/<source-date>.json`], actual: file ? [file] : [],
          ok, missing: ok ? [] : ['validated MoneyDJ source snapshot available by audit time'],
          observed_date: ok ? files[0].slice(0,8) : null };
      },
    },
    exactRule('crawl-mops-monthly-revenue.yml', 'revenue_month',
      (c) => [`data_mops_monthly_revenue/${previousMonth(c.audit_date)}/monthly_revenue.json`],
      'Scheduled runs in the first half of the month collect the previous revenue month.'),
    {
      workflow: 'build-industry-heatmap.yml',
      semantic: 'market_date',
      note: 'Exact-date TWSE listed ordinary stock heatmap; T86 missing records are explicitly nullable, no raw source crawl.',
      check(c) {
        if (c.target_trade_date < '20261228') return {expected:[],actual:[],ok:true,missing:[]};
        const file = `public/industry-heatmap-data/${c.target_trade_date}.json`;
        const p = readJson(file);
        const ok = p?.version===1 && p.date===c.target_trade_date && p.universe>0 && p.quote_count>=.95*p.universe && p.total>0 && p.rows && Object.keys(p.rows).length===p.quote_count && !!p.source?.quote;
        return {expected:[file],actual:exists(file)?[file]:[],ok:Boolean(ok),missing:ok?[]:[file+' (validated same-date snapshot)']};
      },
    },
    {
      workflow: corp.WORKFLOW,
      semantic: 'calendar_date',
      note: 'Daily official TWSE corporate-action capture; historical assessment is not same-day evidence.',
      check(c) {
        const day = compact(addDays(iso(c.audit_date), -1));
        if (day < corp.FIRST_DATE) return {expected:[],actual:[],ok:true,missing:[]};
        const file=corp.dayPath(day),p=readJson(file),v=corp.validateDailyReceipt(p,day,{root:ROOT});
        return {expected:[file],actual:exists(file)?[file]:[],ok:v.errors.length===0,missing:v.errors.length?[file+' ('+v.errors.join('; ')+')']:[],observed_date:p?.date||null};
      },
    },
    {
      workflow: 'collect-mops-material.yml',
      semantic: 'calendar_date',
      note: 'Official MOPS current-date listed-company announcements; prior Taipei calendar day can be explicit zero, but API-only recovery is not proof of live collection.',
      check(c) {
        const day = compact(addDays(iso(c.audit_date), -1));
        if (day < '20261228') return {expected:[],actual:[],ok:true,missing:[]};
        const file = 'data_mops_material/daily/'+day+'.json';
        const p = readJson(file);
        const ok = p?.date===day && p.version===1 && !!p.checked_at && Number.isInteger(p.source_count) && p.source_count>=0 && Array.isArray(p.records) && p.records.length>=p.source_count;
        return {expected:[file],actual:exists(file)?[file]:[],ok:Boolean(ok),missing:ok?[]:[file+' (validated same-date official disclosure list)']};
      },
    },
    {
      workflow: 'collect-market-theme-radar.yml',
      semantic: 'calendar_date',
      note: 'Public global news runs every calendar day independently of TWSE; audited prior Taipei calendar day to allow publication delay. Partial sources explicitly retained.',
      check(c) {
        const day = compact(addDays(iso(c.audit_date), -1));
        if (day < '20261224') return {expected:[],actual:[],ok:true,missing:[]};
        const file = 'data_theme_radar/daily/'+day+'.json';
        const p = readJson(file);
        const ok = p?.date===day && Array.isArray(p.health) && p.health.some(h=>h.status==='ok'||h.status==='no_recent_items') && Array.isArray(p.observations) && Array.isArray(p.outcomes);
        return {expected:[file],actual:exists(file)?[file]:[],ok:Boolean(ok),missing:ok?[]:[file+' (validated public-source check)']};
      },
    },
    {
      workflow: 'collect-active-etf-flow.yml',
      semantic: 'market_date',
      note: 'MIS/T86 exact disclosure date; portfolio supplement can be incomplete without invalidating official daily flow snapshot.',
      check(c) {
        const file = `data_active_etf_flow/${c.target_trade_date}.json`;
        const p = readJson(file);
        const funds = p?.funds;
        const ok = p?.date === c.target_trade_date && Array.isArray(funds) && funds.length >= 20 &&
          ['00981A','00406A','00403A'].every(code => funds.some(f => f.code === code)) &&
          p.foreign && Object.keys(p.foreign).length >= 800;
        return {expected:[file],actual:exists(file)?[file]:[],ok:Boolean(ok),missing:ok?[]:[file+' (validated snapshot)']};
      },
    },
    {
      workflow: ctbc.WORKFLOW,
      semantic: 'market_date',
      note: 'Exact-date CTBC issuer 00406A futures/options; applicable from 20261229, independent of general ETF flow. Explicitly disclosed zero positions are valid.',
      check(c) {
        if (c.target_trade_date < ctbc.FIRST_DATE) return {expected:[],actual:[],ok:true,missing:[]};
        const file = ctbc.snapshotPath(c.target_trade_date);
        const p = readJson(file);
        const errors = ctbc.validateSnapshot(p,c.target_trade_date);
        return {expected:[file],actual:exists(file)?[file]:[],ok:errors.length===0,missing:errors.length?[file+' ('+errors.join('; ')+')']:[],observed_date:p?.date||null};
      },
    },
    exactRule('crawl-pocket-00981a.yml', 'latest_pointer',
      () => ['data_pocket/00981A_holdings_latest.json']),
    {
      workflow: 'crawl-rankings.yml',
      semantic: 'market_date',
      check(c) {
        const date = c.target_trade_date;
        const expected = rankingExpected(date);
        if (date >= officialRank.START) {
          const money = moneyRank.inspect(ROOT,date);
          if(money.stage==='evening_verified')return {expected,actual:expected,ok:true,missing:[],observed_date:date,note:'MoneyDJ 36/36 evening source observation and CSV hashes verified'};
          if(money.stage==='hybrid_verified')return {expected,actual:expected,ok:true,missing:[],observed_date:date,note:'MoneyDJ and TWSE independent same-date verified 36/36'};
          if(money.stage==='partial'||(money.stage==='preliminary'&&money.verified_names)){const actual=money.verified_names.map(n=>'data_fubon/'+officialRank.filename(date,n));return {expected,actual,ok:false,missing:expected.filter(p=>!actual.includes(p)),observed_date:date,note:'Independently verified '+actual.length+'/36'};}
          if(money.stage!=='missing')return {expected,actual:money.stage==='preliminary'?expected:[],ok:false,missing:money.stage==='preliminary'?['MoneyDJ evening re-observation']:expected,observed_date:money.stage==='preliminary'?date:null,note:'MoneyDJ '+money.stage};
          const quality = officialRank.inspect(ROOT,date);
          const actual = quality.stage==='evening_verified'?officialRank.OFFICIAL.map(n=>'data_fubon/'+officialRank.filename(date,n)):[];
          const missing = expected.filter(p=>!actual.includes(p));
          return {expected,actual,ok:false,missing,observed_date:actual.length?date:null,note:'TWSE evening verified '+actual.length+'/20; 16 main-force rankings pending validated complete branch source'};
        }
        const missing = expected.filter((p) => !exists(p));
        return { expected, actual: expected.filter(exists), ok: missing.length === 0, missing };
      },
    },
    sourceManifestRule('crawl-refined-product-tightness.yml', 'source_observation_date',
      'data_refined_product_tightness/manifest.json', 'latest_date', 'latest_file',
      (d) => `data_refined_product_tightness/${d}/refined_product_tightness.json`,
      'Aligned EIA observation_date is canonical; it may lag the audit trade date.'),
    prefixFilesRule('crawl-sma.yml', 'market_date', 'data_fubon',
      (f, c) => f.startsWith(`fubon_${c.target_trade_date}_sma`),
      (c) => `fubon_${c.target_trade_date}_sma*.json`),
    exactRule('crawl-taifex-major-institutional-traders-futures-contracts.yml', 'market_date',
      (c) => [`data_taifex_major_institutional_traders_futures_contracts/${c.target_trade_date}_taifex_major_institutional_traders_futures_contracts.json`]),
    exactRule('crawl-taifex-major-institutional-traders-futures-options.yml', 'market_date',
      (c) => [`data_taifex_major_institutional_traders_futures_options/${c.target_trade_date}_taifex_major_institutional_traders_futures_options.csv`]),
    {
      workflow: 'crawl-tdcc-shareholding-snapshot.yml',
      semantic: 'source_observation_date',
      note: 'TDCC weekly observed_date is source-owned; latest.json must point to an archived canonical weekly file available by audit time.',
      check(c) {
        const latest = readJson('data_tdcc_shareholding/latest.json');
        const observed = String(latest?.observed_date || '').replaceAll('-', '');
        const canonical = latest?.canonical_file ? `data_tdcc_shareholding/${latest.canonical_file}` : null;
        const available = latest?.available_at ? new Date(latest.available_at) : null;
        const auditBoundary = new Date(`${iso(c.audit_date)}T07:01:00+08:00`);
        const ok = DATE_RE.test(observed)
          && observed <= c.target_trade_date
          && Boolean(canonical)
          && exists(canonical)
          && available instanceof Date
          && !Number.isNaN(available.getTime())
          && available <= auditBoundary;
        return {
          expected: ['data_tdcc_shareholding/latest.json', canonical || 'data_tdcc_shareholding/weekly/<observed_date>.json'],
          actual: ['data_tdcc_shareholding/latest.json', canonical].filter(Boolean).filter(exists),
          ok,
          missing: ok ? [] : ['valid TDCC latest pointer and canonical weekly snapshot available by audit time'],
          observed_date: observed || null,
        };
      },
    },
    exactRule('crawl-twse-institutional-investors.yml', 'market_date',
      (c) => [`data_twse_institutional_investors/${c.target_trade_date}_twse_institutional_investors.json`]),
    exactRule('crawl-twse-institutional-summaries.yml', 'market_date',
      (c) => [
        `data_twse_foreign_investors/${c.target_trade_date}_twse_foreign_investors.json`,
        `data_twse_investment_trust/${c.target_trade_date}_twse_investment_trust.json`,
        `data_twse_dealers/${c.target_trade_date}_twse_dealers.json`,
      ]),
    exactRule('crawl-twse-margin-balance.yml', 'market_date',
      (c) => [`data_twse_margin_balance/${c.target_trade_date}_twse_margin_balance.csv`]),
    exactRule('crawl-tpex-daily-market-data.yml', 'market_date',
      (c) => [
        `data_tpex_daily_quotes/${c.target_trade_date}_tpex_daily_quotes.json`,
        `data_tpex_margin_balance/${c.target_trade_date}_tpex_margin_balance.json`,
        'data_tpex_daily_quotes/compact-history.json',
      ],
      'Scheduled TPEx collection must persist same-trade-date quotes and margin balance; compact history is the durable frontend pointer.'),
    exactRule('crawl-twse-mi-index.yml', 'market_date',
      (c) => [`data_twse_mi_index/${c.target_trade_date}_twse_mi_index.json`]),
    {
      workflow: 'crawl-twse-quarterly-financial-quality.yml',
      semantic: 'fiscal_quarter',
      note: 'TWSE endpoint is a source-owned latest fiscal period snapshot, not a daily artifact.',
      check() {
        const period = newestPeriodDirectory('data_twse_quarterly_financial_quality', /^20\d{2}Q[1-4]$/);
        const file = period ? `data_twse_quarterly_financial_quality/${period}/income-statement-general.json` : null;
        const ok = Boolean(file) && exists(file);
        return {
          expected: [file || 'data_twse_quarterly_financial_quality/<YYYYQn>/income-statement-general.json'],
          actual: ok ? [file] : [],
          ok,
          missing: ok ? [] : ['latest quarterly income-statement-general.json'],
          fiscal_period: period,
        };
      },
    },
    exactRule('crawl-twse-twt49u.yml', 'market_date',
      (c) => [`data_twse_twt49u/${c.target_trade_date}_twt49u.json`]),
    exactRule('crawl-vix-index.yml', 'market_date',
      (c) => [`data_vix/${c.target_trade_date}/vix.json`]),
    exactRule('daily-gainers-over-5.yml', 'market_date',
      (c) => [`data_daily_gain_over_5/${c.target_trade_date}.json`, `data_daily_gain_over_5/market-summary/${c.target_trade_date}.json`]),
    {
      workflow: 'daily-prediction-replay.yml',
      semantic: 'forecast_date',
      check(c) {
        const expected = [
          `data_predictions/${c.target_trade_date}`,
          `data_predictions_v2/${c.target_trade_date}`,
          `data_prediction_comparisons/${c.target_trade_date}`,
        ];
        const missing = expected.filter((p) => !exists(p));
        return { expected, actual: expected.filter(exists), ok: missing.length === 0, missing };
      },
    },
    exactRule('daily-stock-prediction.yml', 'forecast_date',
      (c) => [`data_predictions/${c.target_trade_date}`, `data_predictions_v2/${c.target_trade_date}`]),
    {
      workflow: 'momentum-history-replay.yml',
      semantic: 'repository_versioned_snapshot',
      note: 'Momentum outputs are versioned directories driven by completed strategy snapshots. signal_date is the base trade date, so it must not be forced to equal the audit target trade date.',
      check(c) {
        const historyManifestPath = 'data_prediction_analysis/momentum-history/v1/manifest.json';
        const replayManifestPath = 'data_prediction_analysis/momentum-replay/v1/manifest.json';
        const summaryPath = 'data_prediction_analysis/momentum-research/v1/summary.json';
        const historyManifest = readJson(historyManifestPath);
        const replayManifest = readJson(replayManifestPath);
        const summary = readJson(summaryPath);
        const historyDates = Object.keys(historyManifest?.dates || {}).filter((d) => DATE_RE.test(d)).sort();
        const replayDates = Object.keys(replayManifest?.dates || {}).filter((d) => DATE_RE.test(d)).sort();
        const summaryDates = Array.isArray(summary?.signal_dates)
          ? summary.signal_dates.filter((d) => DATE_RE.test(String(d))).map(String).sort()
          : [];
        const latestHistory = historyDates.at(-1) || null;
        const latestReplay = replayDates.at(-1) || null;
        const latestSummary = summaryDates.at(-1) || null;
        const historyFile = latestHistory
          ? `data_prediction_analysis/momentum-history/v1/${latestHistory}.json`
          : null;
        const replayFile = latestReplay
          ? `data_prediction_analysis/momentum-replay/v1/${latestReplay}.json`
          : null;
        const ok = Boolean(historyManifest)
          && Boolean(replayManifest)
          && Boolean(summary)
          && Boolean(latestHistory)
          && latestHistory <= c.target_trade_date
          && latestReplay === latestHistory
          && latestSummary === latestHistory
          && exists(historyFile)
          && exists(replayFile);
        const expected = [
          historyManifestPath,
          replayManifestPath,
          summaryPath,
          historyFile || 'data_prediction_analysis/momentum-history/v1/<latest-signal-date>.json',
          replayFile || 'data_prediction_analysis/momentum-replay/v1/<latest-signal-date>.json',
        ];
        return {
          expected,
          actual: expected.filter((p) => !p.includes('<') && exists(p)),
          ok,
          missing: ok ? [] : ['consistent Momentum v1 history/replay manifests, summary, and latest signal-date files'],
          signal_date: latestHistory,
        };
      },
    },
    exactRule('poc-turso-live-shadow-daily.yml', 'repository_versioned_snapshot',
      () => ['docs/handoffs/turso-twse-institutional-phase13-deployment.md'],
      'Shadow-only database evidence lives in Turso and ephemeral Actions reports; registry verifies only immutable Phase 13 deployment handoff, not a daily production file.'),
    exactRule('prepare-market-environment.yml', 'forecast_date',
      (c) => [`data_market_environment/${c.target_trade_date}/market_environment.json`]),
    exactRule('refresh-finmind-quarterly-financial-quality-due.yml', 'repository_versioned_snapshot',
      () => ['data_prediction_analysis/quarterly-financial-quality/financial-quality-master.json'],
      'Scheduled freshness maintenance may be a no-op; the durable contract is that the canonical master exists and refresh waves rebuild it after due per-stock updates.'),
    exactRule('publish-daily-gainers-ai-analysis.yml', 'market_date',
      (c) => [
        `data_daily_gain_over_5/analysis-ai/${c.target_trade_date}.json`,
        `data_daily_gain_over_5/analysis/${c.target_trade_date}.json`,
        `data_daily_gain_over_5/market-summary/${c.target_trade_date}.json`,
      ]),
    prefixFilesRule('retry-institutional.yml', 'market_date', 'data_fubon',
      (f, c) => f.startsWith(`fubon_${c.target_trade_date}_institutional`),
      (c) => `fubon_${c.target_trade_date}_institutional*.json`),
    prefixFilesRule('retry-sma.yml', 'market_date', 'data_fubon',
      (f, c) => f.startsWith(`fubon_${c.target_trade_date}_sma`),
      (c) => `fubon_${c.target_trade_date}_sma*.json`),
    exactRule('update-non-trading-days.yml', 'date_independent',
      () => ['data_history_sma/non_trading_days.json']),
    exactRule('update-official-market-constraints.yml', 'forecast_date',
      (c) => [
        `data_prediction_context/${c.target_trade_date}/latest.json`,
        `data_market_constraints/${c.target_trade_date}/snapshot.json`,
        `data_market_constraints/${c.target_trade_date}/disposition.json`,
        `data_market_constraints/${c.target_trade_date}/night-futures.json`,
      ]),
    {
      workflow: 'update-twse-industry.yml',
      semantic: 'date_independent',
      check() {
        const files = listFiles('data_twse').filter((f) => f.startsWith('twse_industry'));
        return {
          expected: ['data_twse/twse_industry*'],
          actual: files.map((f) => `data_twse/${f}`),
          ok: files.length > 0,
          missing: files.length ? [] : ['data_twse/twse_industry*'],
        };
      },
    },
    exactRule('collect-institutional-accumulation-catalyst-prospective-canary.yml', 'repository_versioned_snapshot',
      () => ['data_research/institutional-flow/institutional-accumulation-catalyst-bounded-scheduled-canary-state-v1.json'],
      'The bounded canary durable state is its versioned occurrence checkpoint.'),
    prefixFilesRule('daily-gainers-video-upload-orchestrator.yml', 'upload_receipt',
      'video_upload_receipts/daily-gainers',
      (f) => /^20\\d{6}\\.json$/.test(f),
      () => 'YYYYMMDD.json',
      'The orchestrator records durable date-scoped upload receipts; registering its output does not enable or invoke publishing.'),
    {
      workflow: 'daily-gainers-tts-scene-recovery.yml',
      semantic: 'date_scoped_manifest',
      note: 'Each frozen final narration plan requires a matching text-only TTS manifest on main; no frozen plan is a valid no-work state.',
      check() {
        const scripts = listFiles('research_pending/daily-gainers-render-scripts')
          .filter((f) => /^20\\d{6}\\.json$/.test(f))
          .sort();
        const expected = scripts.map((f) => `research_pending/daily-gainers-tts/${f}`);
        const missing = expected.filter((p) => !exists(p));
        return {
          expected: expected.length ? expected : ['matching TTS manifest for each frozen narration plan, when present'],
          actual: expected.filter((p) => exists(p)),
          ok: missing.length === 0,
          missing,
        };
      },
    },
    {
      workflow: 'warrant-scraper.yml',
      semantic: 'source_observation_date',
      note: 'Warrant canonical date is source-title-owned; audit validates that the date-independent TWSE output set exists rather than inventing a target-date filename.',
      check() {
        const files = listFiles('data_twse').filter((f) => /warrant|權證/i.test(f));
        return {
          expected: ['data_twse/<warrant canonical outputs>'],
          actual: files.map((f) => `data_twse/${f}`),
          ok: files.length > 0,
          missing: files.length ? [] : ['data_twse/<warrant canonical outputs>'],
        };
      },
    },
  ];
}

function audit({ now = new Date(), auditDate = '', holidays = loadHolidaySet() } = {}) {
  const ctx = resolveAuditDates({ now, auditDate, holidays });
  const rules = buildRules();
  const results = rules.map((rule) => {
    const detail = rule.check(ctx);
    return {
      workflow: rule.workflow,
      semantic: rule.semantic,
      note: rule.note || '',
      ...detail,
    };
  });
  const missing = results.filter((r) => !r.ok);
  const registered = new Set(rules.map((rule) => rule.workflow));
  const scheduled = scheduledWorkflowFiles();
  const unregistered = scheduled.filter((name) => !registered.has(name));
  const staleRegistry = [...registered].filter((name) => !scheduled.includes(name));

  const status = unregistered.length
    ? 'registry_gap'
    : missing.length
      ? 'missing_outputs'
      : 'complete';

  return {
    schema_version: 2,
    generated_at: now.toISOString(),
    time_zone: 'Asia/Taipei',
    ...ctx,
    workflow_count: results.length,
    scheduled_workflow_count: scheduled.length,
    missing_count: missing.length,
    registry_gap_count: unregistered.length,
    stale_registry_count: staleRegistry.length,
    failure_count: missing.length + unregistered.length,
    ok_count: results.length - missing.length,
    status,
    scheduled_workflows: scheduled,
    unregistered_scheduled_workflows: unregistered,
    stale_registry_workflows: staleRegistry,
    results,
    missing,
  };
}

function markdownSummary(report) {
  const lines = [
    '# Scheduled workflow output audit',
    '',
    `- Audit date (Taipei): **${report.audit_date}**`,
    `- Previous trading day: **${report.target_trade_date}**`,
    `- Workflows checked: **${report.workflow_count}**`,
    `- Missing outputs: **${report.missing_count}**`,
    `- Unregistered scheduled workflows: **${report.registry_gap_count}**`,
    '',
    '| Workflow | Semantic | Status | Evidence |',
    '| --- | --- | --- | --- |',
  ];
  for (const row of report.results) {
    const evidence = row.ok
      ? (row.actual.slice(0, 3).join('<br>') || 'validated')
      : row.missing.join('<br>');
    lines.push(`| \`${row.workflow}\` | \`${row.semantic}\` | ${row.ok ? '✅' : '❌'} | ${evidence} |`);
  }
  lines.push('');
  return lines.join('\n');
}

function main() {
  const args = parseArgs();
  const now = args.get('now') ? new Date(args.get('now')) : new Date();
  if (Number.isNaN(now.getTime())) throw new Error(`Invalid --now: ${args.get('now')}`);
  const report = audit({ now, auditDate: args.get('audit-date') || '' });

  const output = args.get('output');
  if (output) {
    const abs = path.resolve(ROOT, output);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, `${JSON.stringify(report, null, 2)}\n`);
  }

  const summary = markdownSummary(report);
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${summary}\n`);
  process.stdout.write(`${JSON.stringify({
    status: report.status,
    audit_date: report.audit_date,
    target_trade_date: report.target_trade_date,
    workflow_count: report.workflow_count,
    missing_count: report.missing_count,
    registry_gap_count: report.registry_gap_count,
    failure_count: report.failure_count,
    unregistered_scheduled_workflows: report.unregistered_scheduled_workflows,
    missing: report.missing.map((row) => ({ workflow: row.workflow, missing: row.missing })),
  }, null, 2)}\n`);

  if (report.failure_count > 0 && !args.has('no-fail')) process.exitCode = 1;
}

if (require.main === module) {
  try { main(); } catch (error) {
    console.error(error.stack || error.message);
    process.exitCode = 1;
  }
}

module.exports = {
  audit,
  buildRules,
  markdownSummary,
  previousMonth,
  rankingExpected,
  resolveAuditDates,
  scheduledWorkflowFiles,
  validateTsmcDashboard,
};


