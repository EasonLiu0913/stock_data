// Playwright is loaded only when performing live collection.
const fs = require('fs');
const crypto = require('node:crypto');
const path = require('path');

const NAVIGATION_TIMEOUT_MS = 45000;
const SOURCE_PROVIDER = 'cathay';
const SOURCE_BASE = 'https://djinfo.cathaysec.com.tw/z/zg/zgb/zgb0.djhtm';
const MAX_RETRIES = 3;
const RETRY_BASE_DELAY_MS = 5000;
const FINALIZE_NO_DATA_AFTER_ATTEMPTS = MAX_RETRIES * 2;
const NO_DATA_TEXT = '無此券商分點交易資料';
const CSV_HEADER = 'BrokerName,BrokerID,BranchName,BranchID,Type,StockName,Amount,BuyAmount,SellAmount';

function wait(milliseconds) {
    return new Promise(resolve => setTimeout(resolve, milliseconds));
}

function atomicWrite(filePath, content) {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    const temporaryPath = `${filePath}.tmp-${process.pid}`;
    fs.writeFileSync(temporaryPath, content, 'utf8');
    fs.renameSync(temporaryPath, filePath);
}

function readJsonIfExists(filePath, fallback) {
    if (!fs.existsSync(filePath)) return fallback;
    try {
        return JSON.parse(fs.readFileSync(filePath, 'utf8'));
    } catch (error) {
        console.warn(`Unable to read existing status file; starting with an empty retry queue: ${error.message}`);
        return fallback;
    }
}

function readCsvLines(filePath) {
    if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) return [];
    return fs.readFileSync(filePath, 'utf8')
        .replace(/^\uFEFF/, '')
        .split(/\r?\n/)
        .filter(line => line.trim() !== '');
}

function hasCsvHeader(filePath) {
    const lines = readCsvLines(filePath);
    return lines.length > 0 && lines[0] === CSV_HEADER;
}

function hasCsvDataRows(filePath) {
    const lines = readCsvLines(filePath);
    return lines.length > 1 && lines[0] === CSV_HEADER;
}

function hasVerifiedCsv(task,e,date){
    if(!hasCsvHeader(task.filePath))return false;
    return !require('./check_fubon_brokers_trade').validateCathayEvidence(e,task,date,fs.readFileSync(task.filePath),readCsvLines(task.filePath).length-1);
}

function retryKey(brokerId, branchId) {
    return `${brokerId}:${branchId}`;
}

function normalizePendingRetries(status) {
    const entries = Array.isArray(status?.pendingRetries)
        ? status.pendingRetries
        : Array.isArray(status?.failures)
            ? status.failures
            : [];
    const map = new Map();
    for (const item of entries) {
        if (!item?.brokerId || !item?.branchId) continue;
        map.set(retryKey(item.brokerId, item.branchId), { ...item });
    }
    return map;
}

function normalizeValidNoData(status) {
    const entries = Array.isArray(status?.validNoData) ? status.validNoData : [];
    const map = new Map();
    for (const item of entries) {
        if (!item?.brokerId || !item?.branchId) continue;
        map.set(retryKey(item.brokerId, item.branchId), { ...item });
    }
    return map;
}

function buildRetryItem(task, previous, reason, error, attemptsThisRun) {
    const now = new Date().toISOString();
    return {
        brokerId: task.brokerId,
        brokerName: task.brokerName,
        branchId: task.branchId,
        branchName: task.branchName,
        filename: task.filename,
        url: task.url,
        reason,
        error,
        attempts: Number(previous?.attempts || 0) + attemptsThisRun,
        firstSeenAt: previous?.firstSeenAt || now,
        lastAttemptAt: now
    };
}

function shouldFinalizeNoData(retryItem) {
    return retryItem?.reason === 'no_data_yet'
        && Number(retryItem?.attempts || 0) >= FINALIZE_NO_DATA_AFTER_ATTEMPTS;
}

function buildValidNoDataItem(task, retryItem) {
    return {
        brokerId: task.brokerId,
        brokerName: task.brokerName,
        branchId: task.branchId,
        branchName: task.branchName,
        filename: task.filename,
        url: task.url,
        reason: 'valid_no_data',
        sourceReason: retryItem.reason,
        error: retryItem.error,
        attempts: retryItem.attempts,
        firstSeenAt: retryItem.firstSeenAt,
        lastAttemptAt: retryItem.lastAttemptAt,
        confirmedAt: new Date().toISOString()
    };
}

function validateCathayPage(raw,task,date){
    if(raw.blocked){const err=new Error('Explicit access refusal');err.stopSource=true;throw err;}
    const current=String(raw.header||'').match(/資料日期：\s*(\d{8})/); 
    if(!current||current[1]!==date||raw.broker!==task.brokerId||raw.branch!==task.branchId||
      raw.unit!=='B'||!raw.header.includes('單位：仟元')){
      const e=new Error('Cathay date, broker, branch or currency unit mismatch');e.reason='date_or_identity_mismatch';throw e;
    }
    if(!Array.isArray(raw.data))throw Error('Missing branch rows');
    if(!raw.data.length&&!raw.explicitNoData){const err=new Error('Ambiguous empty branch page');err.reason='ambiguous_empty_page';throw err;}
    const seen=new Set();
    for(const r of raw.data){
      if(!r.name||!['Buy','Sell'].includes(r.type)||![r.buyAmt,r.sellAmt,r.amount].every(x=>/^-?\d+$/.test(String(x)))||
        Number(r.buyAmt)<0||Number(r.sellAmt)<0||
        Math.abs(Number(r.buyAmt)-Number(r.sellAmt)-Number(r.amount))>1||
        (r.type==='Buy'&&Number(r.amount)<0)||(r.type==='Sell'&&Number(r.amount)>0)||
        seen.has(r.type+':'+r.name))throw Error('Malformed or duplicate branch amount row: '+r.name);
      seen.add(r.type+':'+r.name);
    }
    return {...raw,date:current[1]};
}

async function createPage(context) {
    const page = await context.newPage();
    page.setDefaultNavigationTimeout(NAVIGATION_TIMEOUT_MS);
    return page;
}

async function run() {
    const { chromium } = require('playwright');
    const branchesMap = JSON.parse(
        fs.readFileSync(path.join(__dirname, '../config/broker_branches.json'), 'utf8')
    );
    const namesMap = JSON.parse(
        fs.readFileSync(path.join(__dirname, '../config/broker_names.json'), 'utf8')
    );

    const args = process.argv.slice(2);
    const forceDownload = args.includes('--force');
    const argDate = args.find(arg => /^\d{8}$/.test(arg));
    if (!argDate) throw new Error('請指定日期，格式為 YYYYMMDD，例如 20260727');

    const targetY = argDate.slice(0, 4);
    const targetM = argDate.slice(4, 6);
    const targetD = argDate.slice(6, 8);
    const dateStr = argDate;
    const urlDate = `${targetY}-${targetM}-${targetD}`;
    const outputDir = path.join(__dirname, '../data_fubon_brokers_trade', dateStr);
    const statusPath = path.join(outputDir, '_crawl-status.json');
    fs.mkdirSync(outputDir, { recursive: true });

    const previousStatus = readJsonIfExists(statusPath, {});
    const pendingRetries = normalizePendingRetries(previousStatus);
    const validNoData = normalizeValidNoData(previousStatus);
    const sourceEvidence = previousStatus.sourceProvider === SOURCE_PROVIDER ? {...previousStatus.sourceEvidence} : {};
    if(previousStatus.sourceProvider!==SOURCE_PROVIDER && previousStatus.complete!==true){
      // Old ambiguous/empty reports must not count as a new-provider date-confirmed attempt.
      for(const [key,item] of pendingRetries)pendingRetries.set(key,{...item,attempts:0});
      validNoData.clear();
    }
    const startedAt = previousStatus.startedAt || new Date().toISOString();
    const baseUrl = SOURCE_BASE;
    const tasks = [];

    for (const [brokerId, branches] of Object.entries(branchesMap)) {
        const brokerName = namesMap[brokerId] || brokerId;
        for (const branchId of branches) {
            const branchName = namesMap[branchId] || branchId;
            const filename = `${brokerName}_${branchName}_${dateStr}.csv`;
            tasks.push({
                brokerId,
                brokerName,
                branchId,
                branchName,
                filename,
                filePath: path.join(outputDir, filename),
                url: `${baseUrl}?a=${brokerId}&b=${branchId}&c=B&e=${urlDate}&f=${urlDate}`
            });
        }
    }

    if(!forceDownload && previousStatus.complete===true && previousStatus.date===dateStr &&
      previousStatus.expectedCount===tasks.length && tasks.every(t=>previousStatus.sourceProvider===SOURCE_PROVIDER?hasVerifiedCsv(t,sourceEvidence[retryKey(t.brokerId,t.branchId)],dateStr):(hasCsvDataRows(t.filePath)||
        (validNoData.has(retryKey(t.brokerId,t.branchId))&&hasCsvHeader(t.filePath))))){
      console.log('Existing verified complete date; preserving historical source and files.');return;
    }
    // Pending items are always retried first on later scheduled runs.
    tasks.sort((left, right) => {
        const leftPending = pendingRetries.has(retryKey(left.brokerId, left.branchId)) ? 0 : 1;
        const rightPending = pendingRetries.has(retryKey(right.brokerId, right.branchId)) ? 0 : 1;
        return leftPending - rightPending;
    });

    console.log(`Target date: ${targetY}-${targetM}-${targetD}`);
    console.log(`Force download: ${forceDownload}`);
    console.log(`Loaded pending retry queue: ${pendingRetries.size}`);
    console.log(`Loaded valid no-data branches: ${validNoData.size}`);
    console.log(
        `Navigation timeout: ${NAVIGATION_TIMEOUT_MS}ms; retries per run: ${MAX_RETRIES}; ` +
        `confirm no-data after ${FINALIZE_NO_DATA_AFTER_ATTEMPTS} total attempts`
    );

    const browser = await chromium.launch({
        headless: true,
        args: ['--no-sandbox', '--disable-setuid-sandbox']
    });
    const context = await browser.newContext();
    let page = await createPage(context);

    let visitedCount = 0;
    let skippedExistingCount = 0;
    let downloadedCount = 0;
    let retriedFromQueueCount = 0;

    function checkpoint() {
        const pendingList = [...pendingRetries.values()];
        const validNoDataList = [...validNoData.values()];
        const completedDataCount = tasks.filter(task => hasCsvDataRows(task.filePath)&&hasVerifiedCsv(task,sourceEvidence[retryKey(task.brokerId,task.branchId)],dateStr)).length;
        const validNoDataCount = tasks.filter(task => {
            const key = retryKey(task.brokerId, task.branchId);
            return validNoData.has(key) && hasVerifiedCsv(task,sourceEvidence[key],dateStr) && hasCsvHeader(task.filePath) && !hasCsvDataRows(task.filePath);
        }).length;
        const completedCount = completedDataCount + validNoDataCount;
        atomicWrite(statusPath, `${JSON.stringify({
            schemaVersion: 3,
            date: dateStr,
            sourceProvider: SOURCE_PROVIDER,
            sourceEvidence,
            startedAt,
            updatedAt: new Date().toISOString(),
            complete: pendingList.length === 0 && completedCount === tasks.length,
            expectedCount: tasks.length,
            completedCount,
            completedDataCount,
            validNoDataCount,
            visitedCount,
            skippedExistingCount,
            downloadedCount,
            retriedFromQueueCount,
            pendingRetryCount: pendingList.length,
            pendingRetries: pendingList,
            validNoData: validNoDataList,
            failedCount: pendingList.length,
            failures: pendingList
        }, null, 2)}\n`);
    }

    try {
        console.log(`Found ${tasks.length} broker branches to process.`);

        for (let index = 0; index < tasks.length; index += 1) {
            const task = tasks[index];
            const key = retryKey(task.brokerId, task.branchId);
            const previousPending = pendingRetries.get(key);
            const previousValidNoData = validNoData.get(key);
            const validExisting = hasCsvDataRows(task.filePath);
            const headerExisting = hasCsvHeader(task.filePath);
            visitedCount += 1;

            console.log(`[${index + 1}/${tasks.length}] ${task.brokerName}/${task.branchName}`);

            if (!forceDownload && validExisting && !previousPending && hasVerifiedCsv(task,sourceEvidence[key],dateStr)) {
                validNoData.delete(key);
                skippedExistingCount += 1;
                console.log('    ✓ Existing CSV contains data rows, skipping.');
                checkpoint();
                continue;
            }

            if (!forceDownload && previousValidNoData && !previousPending && sourceEvidence[key]?.explicitNoData && headerExisting && !validExisting && hasVerifiedCsv(task,sourceEvidence[key],dateStr)) {
                if (!headerExisting || validExisting) {
                    atomicWrite(task.filePath, `${CSV_HEADER}\n`);
                }
                skippedExistingCount += 1;
                console.log('    ○ Previously confirmed as a valid no-data branch, skipping.');
                checkpoint();
                continue;
            }

            if (previousPending) {
                retriedFromQueueCount += 1;
                console.log(`    ↻ Retrying queued item: ${previousPending.reason || previousPending.error}`);
            } else if (previousValidNoData && forceDownload) {
                console.log('    ↻ Force rechecking a previously confirmed no-data branch.');
            } else if (fs.existsSync(task.filePath) && !validExisting) {
                console.log('    ↻ Existing CSV is header-only or invalid; treating it as pending.');
            }

            let succeeded = false;
            let lastError = null;
            let lastReason = 'request_error';
            let attemptsThisRun = 0;
            let exactNoData = null;
            let exactNoDataAttempts = 0;
            let stopSource = false;

            for (let attempt = 1; attempt <= MAX_RETRIES; attempt += 1) {
                attemptsThisRun = attempt;
                try {
                    console.log(`    Attempt ${attempt}/${MAX_RETRIES}: ${task.url}`);
                    const response = await page.goto(task.url, {
                        waitUntil: 'domcontentloaded',
                        timeout: NAVIGATION_TIMEOUT_MS
                    });
                    const status = response?.status();
                    if (status >= 400) {
                        const e=new Error('Cathay HTTP '+status); e.stopSource=[401,403,410,429,503].includes(status);throw e;
                    }
                    const actualUrl=new URL(page.url());
                    if(actualUrl.origin!==new URL(task.url).origin||/(login|signin|captcha)/i.test(actualUrl.pathname)){
                      const e=new Error('Cathay navigation/login wall');e.stopSource=true;throw e;
                    }
                    const raw = await page.evaluate((noDataText) => {
                        const head=document.querySelector('tr#oScrollHead');
                        const header=head?.innerText||'';
                        const body=document.body?.innerText||'';
                        const cells=Array.from(document.querySelectorAll('#oMainTable td#oAddCheckbox'));
                        const data=cells.map(td=>{
                            const row=td.closest('tr'), table=td.closest('table');
                            const link=td.querySelector('a[href*="Link2Stk"]'),plain=td.innerText.trim();
                            const script=td.querySelector('script')?.textContent||'';
                            // A few normally visible ETF rows are plain text; the row's own
                            // GenLink2stk call identifies their code, not a hidden data endpoint.
                            const m=script.match(/GenLink2stk\(\s*['"](?:AS)?([A-Za-z0-9]+)['"]\s*,\s*['"]([^'"]+)['"]\s*\)/);
                            const name=link?.innerText.trim()||(m&&m[2]===plain?m[1]+plain:'');
                            const side=table?.innerText.trim().startsWith('賣超')?'Sell':table?.innerText.trim().startsWith('買超')?'Buy':'';
                            const cs=Array.from(row.querySelectorAll(':scope > td'));
                            return {name,type:side,buyAmt:cs[1]?.innerText.trim().replace(/,/g,''),sellAmt:cs[2]?.innerText.trim().replace(/,/g,''),amount:cs[3]?.innerText.trim().replace(/,/g,'')};
                        });
                        return {data,header,broker:document.querySelector('select[name="sel_Broker"]')?.value,
                            branch:document.querySelector('select[name="sel_BrokerBranch"]')?.value,
                            branchName:document.querySelector('select[name="sel_BrokerBranch"]')?.selectedOptions[0]?.text,
                            unit:document.querySelector('input[name="R1"]:checked')?.value,
                            explicitNoData:header.includes('分點明細查詢')&&body.includes(noDataText),
                            blocked:!head&&/access denied|too many requests|verify you are human|captcha|請先登入/i.test(body)};
                    }, NO_DATA_TEXT);
                    const result=validateCathayPage(raw,task,dateStr);
                    if (result.data.length === 0) {
                        exactNoData=result;exactNoDataAttempts++;
                        const error=new Error(NO_DATA_TEXT);error.reason='no_data_yet';throw error;
                    }
                    const csvRows = result.data.map(item =>
                        `${task.brokerName},${task.brokerId},${task.branchName},${task.branchId},${item.type},${item.name},"${item.amount}","${item.buyAmt}","${item.sellAmt}"`
                    ).join('\n');
                    atomicWrite(task.filePath, `${CSV_HEADER}\n${csvRows}\n`);

                    if (!hasCsvDataRows(task.filePath)) {
                        throw new Error('CSV validation failed after writing data rows');
                    }

                    sourceEvidence[key]={provider:SOURCE_PROVIDER,sourceUrl:task.url,date:result.date,brokerId:task.brokerId,branchId:task.branchId,
                      displayedBranchName:result.branchName,unit:'仟元',rows:result.data.length,sha256:crypto.createHash('sha256').update(fs.readFileSync(task.filePath)).digest('hex')};
                    downloadedCount += 1;
                    succeeded = true;
                    pendingRetries.delete(key);
                    validNoData.delete(key);
                    console.log(`    ✓ Saved ${task.filename}; rows=${result.data.length}; removed from retry queue.`);
                    break;
                } catch (error) {
                    lastError = error;
                    lastReason = error.reason || 'request_error';
                    if(lastReason!=='no_data_yet'){exactNoData=null;exactNoDataAttempts=0;}
                    console.error(`    ✗ Attempt ${attempt}/${MAX_RETRIES} failed: ${error.message}`);
                    if(error.stopSource){stopSource=true;break;}
                    if (attempt < MAX_RETRIES) {
                        try { await page.close(); } catch { /* ignore */ }
                        page = await createPage(context);
                        const delay = RETRY_BASE_DELAY_MS * attempt;
                        console.log(`    Retrying after ${delay}ms with a fresh page...`);
                        await wait(delay);
                    }
                }
            }

            if (!succeeded) {
                const retryItem = buildRetryItem(
                    task,
                    lastReason==='no_data_yet' ? (previousPending?.reason==='no_data_yet'&&previousPending.sourceProvider===SOURCE_PROVIDER&&previousPending.evidenceDate===dateStr?previousPending:null) : previousPending,
                    lastReason,
                    lastError?.message || 'Unknown error',
                    lastReason==='no_data_yet'?exactNoDataAttempts:attemptsThisRun
                );
                retryItem.sourceProvider=SOURCE_PROVIDER;
                if(exactNoData)retryItem.evidenceDate=dateStr;

                if (exactNoData && shouldFinalizeNoData(retryItem)) {
                    atomicWrite(task.filePath, `${CSV_HEADER}\n`);
                    pendingRetries.delete(key);
                    validNoData.set(key, buildValidNoDataItem(task, retryItem));
                    sourceEvidence[key]={provider:SOURCE_PROVIDER,sourceUrl:task.url,date:exactNoData.date,brokerId:task.brokerId,branchId:task.branchId,
                      displayedBranchName:exactNoData.branchName,unit:'仟元',rows:0,explicitNoData:true,sha256:crypto.createHash('sha256').update(fs.readFileSync(task.filePath)).digest('hex')};
                    console.log(
                        `    ○ Confirmed valid no-data after ${retryItem.attempts} attempts; ` +
                        'saved a header-only CSV and removed it from the retry queue.'
                    );
                } else {
                    // Do not preserve a misleading header-only CSV unless it has been confirmed as valid no-data.
                    if (fs.existsSync(task.filePath) && !hasCsvDataRows(task.filePath)) {
                        fs.unlinkSync(task.filePath);
                    }
                    validNoData.delete(key);
                    pendingRetries.set(key, retryItem);
                    console.error(`    ⚠ Added to pending retry queue after ${MAX_RETRIES} attempts.`);
                }
            }

            checkpoint();
            if(stopSource){console.error('Cathay access unavailable or refused; stop without further requests');process.exitCode=3;return;}
            if (index < tasks.length - 1) {
                await wait(Math.floor(Math.random() * 7001) + 1000);
            }
        }

        checkpoint();
        console.log(
            `Completed crawl: expected=${tasks.length}, downloaded=${downloadedCount}, ` +
            `skipped=${skippedExistingCount}, validNoData=${validNoData.size}, ` +
            `pendingRetries=${pendingRetries.size}`
        );
        if (pendingRetries.size > 0) process.exitCode = 2;
    } catch (error) {
        console.error('Fatal crawler error:', error);
        checkpoint();
        process.exitCode = 1;
    } finally {
        await browser.close();
    }
}

if (require.main === module) {
    run().catch(error => {
        console.error('Unable to start crawler:', error);
        process.exitCode = 1;
    });
}

module.exports = {
    CSV_HEADER,
    FINALIZE_NO_DATA_AFTER_ATTEMPTS,
    NO_DATA_TEXT,
    buildRetryItem,
    buildValidNoDataItem,
    hasCsvDataRows,
    hasCsvHeader,
    normalizePendingRetries,
    normalizeValidNoData,
    retryKey,
    shouldFinalizeNoData,
    validateCathayPage,
    SOURCE_PROVIDER,
    SOURCE_BASE,
    run
};

