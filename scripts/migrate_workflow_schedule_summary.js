#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const WORKFLOW_DIR = path.join(ROOT, '.github', 'workflows');
const JOB_MARKER = '# schedule-timing-summary:v1';
const STEP_MARKER = '# schedule-timing-summary:v2';

const LEGACY_UNMARKED_EXCEPTIONS = new Set([
  // Frozen Round 2 / self-trigger or self-auditing workflows. Round 1 must not
  // normalize these YAML files because editing them can launch their own
  // production/research/CI workflow or expand the bounded migration scope.
  'materialize-institutional-accumulation-catalyst-outcome-association-execution.yml',
  'repair-trading-calendar-freshness.yml',
  'test-institutional-accumulation-catalyst-outcome-association-protocol.yml',
  'test-scheduled-workflow-registry.yml',
  'verify-institutional-accumulation-catalyst-outcome-association-execution.yml',
]);

const EMBEDDED_TARGETS = new Map([
  ['momentum-history-replay.yml', 'validate'],
  ['backfill-oversold-rebound-coverage.yml', 'plan'],
  ['build-twse-market-chart.yml', 'route-and-daily-refresh'],
  ['build-tsmc-equipment-demand-dashboard.yml', 'build'],
  ['crawl-fubon-broker-details.yml', 'validate-inputs'],
  ['crawl-sma.yml', 'crawl-sma'],
  ['daily-gainers-over-5.yml', 'generate'],
  ['daily-prediction-replay.yml', 'preflight'],
  ['daily-stock-prediction.yml', 'generate_v1'],
  ['refresh-finmind-quarterly-financial-quality-due.yml', 'plan'],
  ['calculate-twse-margin-maintenance.yml', 'calculate'],
  ['crawl-twse-institutional-investors.yml', 'crawl-twse-institutional-investors'],
  ['crawl-twse-margin-balance.yml', 'crawl-twse-margin-balance'],
  ['crawl-twse-quarterly-financial-quality.yml', 'crawl'],
  ['retry-institutional.yml', 'retry-institutional'],
  ['crawl-rankings.yml', 'crawl-rankings'],
  ['crawl-market-news.yml', 'crawl'],
  ['crawl-fubon-brokers-trade.yml', 'crawl'],
  ['crawl-twse-institutional-summaries.yml', 'crawl'],
  ['crawl-cnn-fear-and-greed.yml', 'crawl'],
  ['crawl-taifex-major-institutional-traders-futures-options.yml', 'crawl-taifex-futures-options'],
  ['crawl-tpex-daily-market-data.yml', 'crawl'],
  ['analyze-daily-gainers-margin-flow-2200.yml', 'prepare-ai-facts'],
  ['publish-daily-gainers-ai-analysis.yml', 'validate-and-publish'],
  ['crawl-eia-crude-spot.yml', 'collect'],
  ['crawl-tdcc-shareholding-snapshot.yml', 'archive'],
  ['update-twse-industry.yml', 'update-twse-industry'],
  ['crawl-external-market-indicators.yml', 'crawl'],
  ['crawl-institutional.yml', 'crawl-institutional'],
  ['crawl-mops-monthly-revenue.yml', 'crawl'],
  ['crawl-pocket-00981a.yml', 'crawl-pocket-00981a'],
  ['crawl-refined-product-tightness.yml', 'collect'],
  ['crawl-taifex-major-institutional-traders-futures-contracts.yml', 'crawl-taifex-futures-contracts'],
  ['crawl-twse-mi-index.yml', 'crawl-twse-mi-index'],
  ['crawl-twse-twt49u.yml', 'crawl'],
  ['crawl-vix-index.yml', 'crawl'],
  ['update-non-trading-days.yml', 'update-non-trading-days'],
  ['retry-sma.yml', 'retry-sma'],
  ['prepare-market-environment.yml', 'prepare'],
  ['warrant-scraper.yml', 'scrape-warrant'],
  ['update-official-market-constraints.yml', 'update'],
  ['build-etf-market-regime-analysis.yml', 'build'],
]);

const JOB = `

  schedule-timing-summary:
    ${JOB_MARKER}
    name: 排程時間摘要
    if: github.event_name == 'schedule'
    runs-on: ubuntu-24.04
    steps:
      - name: Checkout repository for schedule summary
        uses: actions/checkout@v7
        with:
          ref: \${{ github.sha }}
          fetch-depth: 1
      - name: Write schedule timing summary
        shell: bash
        env:
          GITHUB_TOKEN: \${{ secrets.GITHUB_TOKEN }}
        run: node scripts/write_workflow_schedule_summary.js
`;

const STEP = `
      ${STEP_MARKER}
      - name: Write schedule timing summary
        if: always() && github.event_name == 'schedule'
        shell: bash
        env:
          GITHUB_TOKEN: \${{ secrets.GITHUB_TOKEN }}
        run: node scripts/write_workflow_schedule_summary.js`;

function normalizeTrailingWhitespace(text) {
  return `${String(text).replace(/\s+$/, '')}\n`;
}

function jobRange(text, jobName) {
  const start = text.indexOf('\n  ' + jobName + ':\n');
  if (start < 0) throw new Error('Target job not found: ' + jobName);
  const next = /\n  [A-Za-z0-9_-]+:\n/g;
  next.lastIndex = start + 1;
  const match = next.exec(text);
  return { start, end: match ? match.index : text.length };
}

function removeManagedJob(text) {
  if (!text.includes('\n  schedule-timing-summary:\n')) return text;
  const range = jobRange(text, 'schedule-timing-summary');
  const block = text.slice(range.start, range.end);
  if (block.trim() !== JOB.trim()) {
    throw new Error('Noncanonical summary job requires manual review');
  }
  return text.slice(0, range.start) + text.slice(range.end);
}

function migrateEmbedded(original, jobName) {
  const base = removeManagedJob(original);
  const range = jobRange(base, jobName);
  const block = base.slice(range.start, range.end);
  if (!/^ {4}steps:\s*$/m.test(block)) throw new Error('Target job has no steps: ' + jobName);
  if (block.includes(STEP_MARKER)) {
    if (!block.includes(STEP.trimEnd()) || block.split(STEP_MARKER).length !== 2) {
      throw new Error('Noncanonical summary step requires manual review');
    }
    return base;
  }
  if (base.includes(STEP_MARKER)) throw new Error('Summary step in unexpected job requires manual review');
  return base.slice(0, range.start) + block.trimEnd() + '\n' + STEP + '\n' + base.slice(range.end);
}

function migrateStandalone(original) {
  if (original.includes(STEP_MARKER)) {
    // Accept an already canonical embedded summary without rewriting any job.
    // Reject ambiguous or mixed layouts, including duplicate markers.
    if (original.split(STEP_MARKER).length !== 2 ||
        !original.includes(STEP.trimEnd()) ||
        original.includes(JOB_MARKER) ||
        original.includes('\n  schedule-timing-summary:\n')) {
      throw new Error('Noncanonical embedded summary requires manual review');
    }
    return original;
  }
  if (original.includes('\n  schedule-timing-summary:\n')) {
    removeManagedJob(original); // validate without rewriting an existing canonical job
    return original;
  }
  return original.trimEnd() + JOB + '\n';
}

function migrateFile(file) {
  const original = fs.readFileSync(file, 'utf8');
  if (!/^jobs:\s*$/m.test(original)) return false;

  // Manual-only and reusable workflows cannot receive a schedule event on their own.
  if (!/^ {2}schedule\s*:/m.test(original)) return false;
  const name = path.basename(file);
  if (LEGACY_UNMARKED_EXCEPTIONS.has(name)) return false;
  const targetJob = EMBEDDED_TARGETS.get(name);
  const updated = targetJob
    ? migrateEmbedded(original, targetJob)
    : migrateStandalone(original);

  if (normalizeTrailingWhitespace(updated) === normalizeTrailingWhitespace(original)) return false;
  fs.writeFileSync(file, updated, 'utf8');
  return true;
}

function selfTest() {
  const os = require('node:os');
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'workflow-summary-migrate-'));

  const standalone = path.join(tempDir, 'legacy.yml');
  fs.writeFileSync(standalone, `name: sample\non:\n  schedule:\n    - cron: '0 0 * * *'\n\njobs:\n  test:\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo ok\n${JOB}`, 'utf8');
  if (migrateFile(standalone)) throw new Error('Canonical standalone job must be stable');

  const embeddedName = 'crawl-cnn-fear-and-greed.yml';
  const embedded = path.join(tempDir, embeddedName);
  fs.writeFileSync(embedded, `name: sample\non:\n  schedule:\n    - cron: '0 0 * * *'\n\njobs:\n  crawl:\n    runs-on: ubuntu-latest\n    steps:\n      - uses: actions/checkout@v7\n      - run: echo ok\n${JOB}`, 'utf8');
  if (!migrateFile(embedded)) throw new Error('Round 1 workflow must migrate to embedded step');
  const migrated = fs.readFileSync(embedded, 'utf8');
  if (migrated.includes('  schedule-timing-summary:')) throw new Error('Embedded workflow retained standalone summary job');
  if (!migrated.includes(STEP_MARKER)) throw new Error('Embedded workflow missing v2 marker');
  if (!migrated.includes("if: always() && github.event_name == 'schedule'")) throw new Error('Embedded workflow missing schedule-only always condition');
  if (migrateFile(embedded)) throw new Error('Canonical embedded step must be idempotent');

  const round2Name = 'crawl-tpex-daily-market-data.yml';
  const round2 = path.join(tempDir, round2Name);
  fs.writeFileSync(round2, `name: sample\non:\n  schedule:\n    - cron: '0 0 * * *'\n\njobs:\n  crawl:\n    runs-on: ubuntu-latest\n    steps:\n      - uses: actions/checkout@v7\n      - run: echo ok\n      ${STEP_MARKER}\n      - name: Write schedule timing summary\n        if: always() && github.event_name == 'schedule'\n        shell: bash\n        env:\n          GITHUB_TOKEN: \${{ secrets.GITHUB_TOKEN }}\n        run: node scripts/write_workflow_schedule_summary.js\n`, 'utf8');
  if (migrateFile(round2)) throw new Error('Canonical Round 2 embedded target must be idempotent');

  const dashboard = path.join(tempDir, 'build-tsmc-equipment-demand-dashboard.yml');
  const downstream = '\n  deploy-pages:\n    uses: ./.github/workflows/deploy-pages.yml\n';
  const dashboardFixture = 'name: sample\non:\n  schedule:\n    - cron: \'0 0 * * *\'\n\njobs:\n  build:\n    runs-on: ubuntu-24.04\n    steps:\n      - run: echo ok' + STEP + '\n' + downstream;
  fs.writeFileSync(dashboard, dashboardFixture, 'utf8');
  migrateFile(dashboard);
  const dashboardMigrated = fs.readFileSync(dashboard, 'utf8');
  if (!dashboardMigrated.includes(downstream.trim()) || !dashboardMigrated.includes(STEP_MARKER) || dashboardMigrated.includes('  schedule-timing-summary:')) throw new Error('Dashboard embedded summary must preserve downstream deployment job');
  if (migrateFile(dashboard)) throw new Error('Dashboard summary must be idempotent');

  const manual = path.join(tempDir, 'manual.yml');
  const manualContent = 'name: manual\non:\n  workflow_dispatch:\njobs:\n  test:\n    runs-on: ubuntu-24.04\n    steps:\n      - run: echo safe\n';
  fs.writeFileSync(manual, manualContent);
  if (migrateFile(manual) || fs.readFileSync(manual, 'utf8') !== manualContent) throw new Error('Manual-only workflow must remain unchanged');
  const guarded = dashboardFixture.replace(STEP, STEP + '\n      - name: Safety gate\n        run: exit 1');
  fs.writeFileSync(dashboard, guarded);
  if (migrateFile(dashboard) || fs.readFileSync(dashboard, 'utf8') !== guarded) throw new Error('Existing safety step must remain unchanged');

  const unregistered = path.join(tempDir, 'unregistered-scheduled.yml');
  fs.writeFileSync(unregistered, guarded);
  if (migrateFile(unregistered) || fs.readFileSync(unregistered, 'utf8') !== guarded) throw new Error('Canonical unregistered embedded summary must remain unchanged');
  fs.writeFileSync(unregistered, guarded.replace('run: node scripts/write_workflow_schedule_summary.js', 'run: echo invalid'));
  let rejected = false;
  try { migrateFile(unregistered); } catch (error) { rejected = /manual review/.test(error.message); }
  if (!rejected) throw new Error('Invalid embedded summary must fail closed');

  fs.rmSync(tempDir, { recursive: true, force: true });
  console.log('migrate_workflow_schedule_summary self-test passed');
}

function main() {
  if (process.argv.includes('--self-test')) return selfTest();
  const files = fs.readdirSync(WORKFLOW_DIR)
    .filter((name) => /\.ya?ml$/i.test(name))
    .sort();
  const changed = [];
  const unchanged = [];
  for (const name of files) {
    const file = path.join(WORKFLOW_DIR, name);
    try {
      if (migrateFile(file)) changed.push(name);
      else unchanged.push(name);
    } catch (error) {
      throw new Error(name + ': ' + error.message, { cause: error });
    }
  }
  console.log(JSON.stringify({
    workflow_count: files.length,
    changed_count: changed.length,
    unchanged_count: unchanged.length,
    changed,
    unchanged,
  }, null, 2));
}

if (require.main === module) main();

module.exports = {
  migrateFile,
  JOB_MARKER,
  STEP_MARKER,
  EMBEDDED_TARGETS,
  LEGACY_UNMARKED_EXCEPTIONS,
  normalizeTrailingWhitespace,
  migrateEmbedded,
  migrateStandalone,
};
