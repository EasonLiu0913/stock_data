const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const { validRow } = require('./sma_incremental_plan');

// --- 設定區 ---
const MAX_CONCURRENCY = 5; // 最大並發數

/**
 * SMA 技術指標資料爬取腳本
 * 
 * 使用方式:
 *   node scripts/crawl_sma_data.js
 *   node scripts/crawl_sma_data.js --date 20260204
 * 
 * 輸出檔案:
 *   data_fubon/fubon_YYYYMMDD_sma.json
 */

(async () => {
 // 取得台北時間 (UTC+8)
 const now = new Date();
 const taipeiDateString = now.toLocaleString('en-US', { timeZone: 'Asia/Taipei', hour12: false });
 const taipeiTime = new Date(taipeiDateString);
 const taipeiHour = taipeiTime.getHours();

 const formatDate = (date) => {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}${month}${day}`;
 };

 const todayStr = formatDate(taipeiTime);
 const yesterdayTaipei = new Date(taipeiTime);
 yesterdayTaipei.setDate(yesterdayTaipei.getDate() - 1);
 const yesterdayStr = formatDate(yesterdayTaipei);

 let targetDateStr = null;

 // 解析命令列參數
 const args = process.argv.slice(2);
 const getArg = (flag) => {
  const idx = args.indexOf(flag);
  return (idx !== -1 && args[idx + 1]) ? args[idx + 1] : null;
 };
 const argDate = getArg('--date');

 if (argDate) {
  targetDateStr = argDate;
  console.log(`📅 使用指定日期: ${targetDateStr}`);
 }

 console.log(
  `📅 系統原始時間 (UTC/Local): ${now.toISOString()}\n` +
  `🌏 台北時間 (UTC+8): ${taipeiDateString} (Hour: ${taipeiHour})\n` +
  `📅 交易日期判斷: 今天=${todayStr}, 昨天=${yesterdayStr}\n`
 );

 function parseCSVLine(line) {
  const result = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
   const char = line[i];
   if (char === '"') { inQuotes = !inQuotes; }
   else if (char === ',' && !inQuotes) { result.push(current.trim()); current = ''; }
   else { current += char; }
  }
  result.push(current.trim());
  return result;
 }

 // 讀取 TWSE 產業分類 CSV 檔案
 const twseIndustryCsvPath = path.join(__dirname, '../data_twse/twse_industry.csv');
 const stockInfoMap = new Map();

 if (fs.existsSync(twseIndustryCsvPath)) {
  console.log(`📁 讀取股票清單: ${twseIndustryCsvPath}`);
  const csvContent = fs.readFileSync(twseIndustryCsvPath, 'utf8');
  const lines = csvContent.split('\n');
  for (let i = 1; i < lines.length; i++) {
   const line = lines[i].trim();
   if (!line) continue;
   const parts = parseCSVLine(line);
   if (parts.length >= 2) {
    const stockCode = parts[0];
    const stockName = parts[1];
    if (stockCode && /^\d+/.test(stockCode)) {
     stockInfoMap.set(stockCode, stockName);
    }
   }
  }
 } else {
  console.error(`❌ 找不到股票清單檔案: ${twseIndustryCsvPath}`);
  process.exit(1);
 }

 let stockNumbers = Array.from(stockInfoMap.keys()).sort();
 console.log(`📊 從 CSV 中提取到 ${stockNumbers.length} 個股票代碼\n`);

 if (stockNumbers.length === 0) {
  console.error('❌ 沒有股票代碼，無法執行。');
  process.exit(1);
 }

 // 啟動瀏覽器
 const browser = await chromium.launch({ headless: true });

 // --- 偵測市場日期 ---
 if (!targetDateStr) {
  console.log('🕵️‍♂️ 正在偵測最新的市場日期 (從前幾檔股票中提取)...');
  const probePage = await browser.newPage();
  try {
   const probeLimit = Math.min(stockNumbers.length, 3);
   for (let i = 0; i < probeLimit; i++) {
    const stockCode = stockNumbers[i];
    const probeUrl = `https://fubon-ebrokerdj.fbs.com.tw/z/zc/zcw/zcw1_${stockCode}.djhtm`;
    try {
     await probePage.goto(probeUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });
     try { await probePage.waitForSelector('.opsBtmTitleK', { timeout: 5000 }); } catch (e) { }

     const dateText = await probePage.evaluate(() => {
      const el = document.querySelector('.opsBtmTitleK');
      return el ? el.innerText.trim() : null;
     });

     if (dateText && /^\d{4}\/\d{2}\/\d{2}$/.test(dateText)) {
      targetDateStr = dateText.replace(/\//g, '');
      console.log(`✅ 偵測到日期: ${dateText} (將以此作為檔名日期)`);
      break;
     }
    } catch (e) {
     console.log(`   ⚠️ 無法從 ${stockCode} 獲取日期: ${e.message}`);
    }
   }
  } finally {
   await probePage.close();
  }

  if (!targetDateStr) {
   targetDateStr = taipeiHour < 14 ? yesterdayStr : todayStr;
   console.warn(`⚠️ 無法自動偵測日期，回退到時間判斷: ${targetDateStr}`);
  }
 }

 console.log(`\n📈 SMA 技術指標資料爬取`);
 console.log(`📁 目標檔案: fubon_${targetDateStr}_sma.json\n`);
 const targetDateKey = `${targetDateStr.substring(0, 4)}/${targetDateStr.substring(4, 6)}/${targetDateStr.substring(6, 8)}`;

 const removeStaleUnknownEntries = (data) => {
  for (const stockData of Object.values(data)) {
   if (stockData && stockData[targetDateKey]) {
    delete stockData.Unknown;
   }
  }
 };

 // 週末判斷：若目標日期為週六或週日，直接結束
 const tgtYear = parseInt(targetDateStr.substring(0, 4));
 const tgtMonth = parseInt(targetDateStr.substring(4, 6)) - 1;
 const tgtDay = parseInt(targetDateStr.substring(6, 8));
 const tgtDayOfWeek = new Date(tgtYear, tgtMonth, tgtDay).getDay();
 if (tgtDayOfWeek === 0 || tgtDayOfWeek === 6) {
  console.log('📅 目標日期為週末（非交易日），跳過爬取。');
  await browser.close();
  return;
 }

 // --- 準備資料 ---
 const outputFilePath = path.join(__dirname, `../data_fubon/fubon_${targetDateStr}_sma.json`);
 let existingData = {};

 if (fs.existsSync(outputFilePath)) {
  try {
   existingData = JSON.parse(fs.readFileSync(outputFilePath, 'utf8'));
   removeStaleUnknownEntries(existingData);
   const existingCount = Object.keys(existingData).filter(key =>
    existingData[key] && Object.keys(existingData[key]).length > 1
   ).length;
   console.log(`📋 發現現有資料檔案，已有 ${existingCount} 個股票的資料\n`);
  } catch (e) {
   throw new Error(`Cannot read existing SMA checkpoint: ${e.message}`);
  }
 }

 // 篩選待處理股票 (跳過已有 SMA 資料的)
 const stockNumbersToProcess = stockNumbers.filter(stock => !validRow(existingData[stock]?.[targetDateKey]));
 const failedListFile = path.join(__dirname, `../data_fubon/fubon_${targetDateStr}_sma_failedList.json`);

 const skippedCount = stockNumbers.length - stockNumbersToProcess.length;
 if (skippedCount > 0) console.log(`⏭️ 跳過 ${skippedCount} 個已有資料的股票\n`);

 console.log(`🚀 開始處理 ${stockNumbersToProcess.length} 個股票 (並發數: ${MAX_CONCURRENCY})...\n`);

 if (stockNumbersToProcess.length === 0) {
  console.log('✅ 所有股票都已有資料，無需處理！');
  if (Object.keys(existingData).length > 0) {
   fs.writeFileSync(outputFilePath, JSON.stringify(existingData, null, 2), 'utf8');
   console.log(`💾 已更新資料到: ${outputFilePath}`);
  }
  if (fs.existsSync(failedListFile)) fs.unlinkSync(failedListFile);
  await browser.close();
  return;
 }

 // --- Worker Pool 實作 ---
 const result = { ...existingData };
 let successCount = 0;
 let failCount = 0;
 const failedStocks = [];
 let checkpointCount=0;
 const atomicWrite=(file,data)=>{
  const tmp=file+'.tmp';
  fs.writeFileSync(tmp,JSON.stringify(data,null,2),'utf8');
  fs.renameSync(tmp,file);
 };
 const saveCheckpoint=()=>{
  if(Object.keys(result).length) atomicWrite(outputFilePath,result);
  const failures=new Map(failedStocks.map(x=>[x.stock,x]));
  const missing=stockNumbers.filter(stock=>!validRow(result[stock]?.[targetDateKey])).map(stock=>failures.get(stock)||{stock,error:'Pending checkpoint'});
  if(missing.length) atomicWrite(failedListFile,missing);
  else if(fs.existsSync(failedListFile)) fs.unlinkSync(failedListFile);
  if(process.env.SMA_PERSIST_CHECKPOINT==='1'){
   const p=require('node:child_process').spawnSync('bash',[path.join(__dirname,'persist_sma_main_checkpoint.sh'),targetDateStr],{stdio:'inherit'});
   if(p.error||p.status!==0)throw p.error||Error('Remote SMA checkpoint failed: '+p.status);
  }
 };
 const queue = [...stockNumbersToProcess];
 const total = stockNumbersToProcess.length;
 let processedCount = 0;

 async function focusChart(context) {
  try {
   const graphEl = context.locator('#SysJustWebGraphDIV').first();
   if (await graphEl.count()) {
    await graphEl.click({ force: true, position: { x: 12, y: 12 } });
   } else {
    await context.locator('body').click({ force: true, position: { x: 12, y: 12 } });
   }
   if (typeof context.waitForTimeout === 'function') {
    await context.waitForTimeout(250);
   }
   return true;
  } catch (e) {
   return false;
  }
 }

 async function getChartDate(context) {
  try {
   const dateText = await context.locator('.opsBtmTitleK').first().textContent({ timeout: 2000 });
   return dateText ? dateText.trim() : '';
  } catch (e) {
   return '';
  }
 }

 async function moveChartToPreviousDay(context, currentDate, stockNumber) {
  const attempts = 3;

  for (let attempt = 1; attempt <= attempts; attempt++) {
   try {
    await focusChart(context);
    const graphEl = context.locator('#SysJustWebGraphDIV').first();
    if (await graphEl.count()) {
     await graphEl.press('ArrowLeft');
    } else {
     await context.locator('body').press('ArrowLeft');
    }

    const changed = await context.waitForFunction(
     (selector, expectedDate) => {
      const el = document.querySelector(selector);
      return !!(el && el.textContent && el.textContent.trim() !== expectedDate);
     },
     '.opsBtmTitleK',
     currentDate,
     { timeout: 3500 }
    ).then(() => true).catch(() => false);

    const nextDate = await getChartDate(context);
    if (changed && nextDate && nextDate !== currentDate) {
     return nextDate;
    }

    console.log(`   ⚠️ [${stockNumber}] ArrowLeft attempt ${attempt}/${attempts} did not move date from ${currentDate}. Refocusing...`);
   } catch (e) {
    console.log(`   ⚠️ [${stockNumber}] ArrowLeft attempt ${attempt}/${attempts} failed: ${e.message}`);
   }
  }

  return await getChartDate(context);
 }

 async function extractSmaData(context) {
  return context.evaluate(() => {
   const sysJustWebGraphDIV = document.querySelector('#SysJustWebGraphDIV');
   if (!sysJustWebGraphDIV) return { error: '找不到 #SysJustWebGraphDIV' };

   let fgTxt = sysJustWebGraphDIV.querySelector('div.op.FgTxt') ||
    sysJustWebGraphDIV.querySelector('div.opsFgTxt') ||
    sysJustWebGraphDIV.querySelector('div[class*="FgTxt"]');
   if (!fgTxt) return { error: '找不到 div.FgTxt' };

   const hasSmaText = (text) => /SMA\d+/.test(text || '');
   let fg0 = fgTxt.querySelector('#fg0') || fgTxt.querySelector('div[id*="fg0"]');
   if (!fg0) {
    const allDivs = Array.from(fgTxt.querySelectorAll('div'));
    fg0 = allDivs.find(div => hasSmaText(div.innerText));
   }
   if (!fg0) return { error: '找不到 div#fg0 或包含 SMA5 的元素' };

   let targetDiv = fg0.querySelector('div.box > div');
   if (!targetDiv) {
    const allDivs = Array.from(fg0.querySelectorAll('div'));
    targetDiv = allDivs.find(div => hasSmaText(div.innerText)) || fg0;
   }

   const spans = Array.from(targetDiv.querySelectorAll('span'));
   let spanTexts = spans.map(span => span.innerText.trim()).filter(text => text);

   if (spanTexts.length === 0) {
    const divText = targetDiv.innerText.trim();
    const pattern = /(SMA\d+)\s*([\d,]+\.?\d*)/g;
    let match;
    while ((match = pattern.exec(divText)) !== null) {
     spanTexts.push(match[1], match[2]);
    }
   }

   const removeCommas = (str) => (typeof str === 'string' ? str.replace(/,/g, '') : str);

   const dateElement = document.querySelector('.opsBtmTitleK');
   if (!dateElement) return { error: '找不到日期元素 .opsBtmTitleK' };

   const dateKey = dateElement.innerText.trim();
   if (!/^\d{4}\/\d{2}\/\d{2}$/.test(dateKey)) {
    return { error: `日期格式錯誤: ${dateKey || '(空白)'}` };
   }

   const dataObj = {};
   const priceLegend = Array.from(document.querySelectorAll('.notehead .opsLegendK'))
    .find(el => {
     const notehead = el.closest('.notehead');
     return el.innerText.trim() === '股價' || (notehead && notehead.innerText.includes('股價'));
    });

   if (priceLegend) {
    const priceContainer = priceLegend.closest('.notehead');
    const priceSpan = priceContainer ? priceContainer.querySelector('.opsTopTitleK span') : null;
    const priceText = priceSpan ? removeCommas(priceSpan.innerText.trim()) : '';
    if (/^\d+(\.\d+)?$/.test(priceText)) {
     dataObj.Price = priceText;
    }
   }

   const setNumericField = (fieldName, selector, extractor) => {
    const el = document.querySelector(selector);
    if (!el) return;
    const rawText = extractor ? extractor(el) : el.innerText.trim();
    const value = removeCommas(rawText).match(/\d+(\.\d+)?/);
    if (value) {
     dataObj[fieldName] = value[0];
    }
   };

   setNumericField('Open', '.opsLegendK-o span', el => el.innerText.trim());
   setNumericField('High', '.opsLegendK-h span', el => el.innerText.trim());
   setNumericField('Low', '.opsLegendK-l span', el => el.innerText.trim());
   setNumericField('Volume', '.opsLegendK-v', el => el.innerText.trim());

   if (spanTexts.length % 2 === 0 && spanTexts.length > 0) {
    for (let i = 0; i < spanTexts.length; i += 2) {
     dataObj[spanTexts[i]] = removeCommas(spanTexts[i + 1]);
    }
   } else if (spanTexts.length > 0) {
    const divText = targetDiv.innerText.trim();
    const pattern = /(SMA\d+)\s*([\d,]+\.?\d*)/g;
    let match;
    while ((match = pattern.exec(divText)) !== null) {
     dataObj[match[1]] = removeCommas(match[2]);
    }
   }

   const requiredFields = ['Price', 'Open', 'High', 'Low', 'Volume'];
   const missingFields = requiredFields.filter(field => !dataObj[field]);
   const hasSmaField = Object.keys(dataObj).some(field => field.startsWith('SMA') && dataObj[field]);
   if (!hasSmaField) {
    missingFields.push('SMA*');
   }
   if (missingFields.length > 0) {
    return { error: `缺少必要欄位: ${missingFields.join(', ')}` };
   }

   return { success: true, date: dateKey, data: { [dateKey]: dataObj } };
  });
 }

 async function moveToTargetDate(context, currentDate, stockNumber) {
  let date = currentDate;
  let moves = 0;
  const maxMoves = 60;

  while (date > targetDateKey && moves < maxMoves) {
   const nextDate = await moveChartToPreviousDay(context, date, stockNumber);
   if (!nextDate || nextDate === date) {
    return { error: `無法切換到目標日期: 目前 ${date}，預期 ${targetDateKey}` };
   }
   date = nextDate;
   moves++;
  }

  if (date < targetDateKey) {
   return { error: `日期早於目標日期: 取得 ${date}，預期 ${targetDateKey}` };
  }

  return extractSmaData(context);
 }

 // 處理單一股票的函數
 async function processStock(page, stockNumber) {
  processedCount++;
  const currentIdx = processedCount;
  const url = `https://fubon-ebrokerdj.fbs.com.tw/z/zc/zcw/zcw1_${stockNumber}.djhtm`;

  try {
   await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });
   await page.waitForTimeout(1000); // 等待圖表載入

   // 處理 iframe
   let targetFrame = page;
   try {
    const iframeElement = await page.$('#SysJustIFRAMEDIV iframe');
    if (iframeElement) {
     const frameContent = await iframeElement.contentFrame();
     if (frameContent) {
      targetFrame = frameContent;
      await targetFrame.waitForSelector('#SysJustWebGraphDIV', { timeout: 10000 });
     }
    } else {
     await page.waitForSelector('#SysJustWebGraphDIV', { timeout: 10000 });
    }
   } catch (e) {
    try { await page.waitForSelector('#SysJustWebGraphDIV', { timeout: 5000 }); } catch (e2) { }
   }

   // 提取 SMA 資料
   const chartDate = await getChartDate(targetFrame);
   let data;
   if (/^\d{4}\/\d{2}\/\d{2}$/.test(chartDate) && chartDate > targetDateKey) {
    console.log(`  ↩️  [${currentIdx}/${total}] ${stockNumber}: 取得 ${chartDate}，嘗試回切到 ${targetDateKey}`);
    data = await moveToTargetDate(targetFrame, chartDate, stockNumber);
   } else {
    data = await extractSmaData(targetFrame);
   }

   if (data.error) {
    console.log(`  ❌ [${currentIdx}/${total}] ${stockNumber}: ${data.error}`);
    failCount++;
    failedStocks.push({ stock: stockNumber, url: url, error: data.error });
   } else if (data.date === targetDateKey && !validRow(data.data?.[targetDateKey])) {
    failCount++;
    failedStocks.push({ stock: stockNumber, url, error: 'Invalid required target-date SMA fields' });
   } else if (data.date !== targetDateKey) {
    const errorPrefix = data.date < targetDateKey ? '日期早於目標日期' : '日期不符';
    const errorMessage = `${errorPrefix}: 取得 ${data.date}，預期 ${targetDateKey}`;
    console.log(`  ❌ [${currentIdx}/${total}] ${stockNumber}: ${errorMessage}`);
    failCount++;
    failedStocks.push({ stock: stockNumber, url: url, error: errorMessage });
   } else {
    console.log(`  ✅ [${currentIdx}/${total}] ${stockNumber}: SMA OK`);
    const stockData = { ...(result[stockNumber] || {}) };
    delete stockData.Unknown;
    result[stockNumber] = {
     ...stockData,
     StockName: stockInfoMap.get(stockNumber) || '',
     ...data.data
    };
    successCount++;
   }

  } catch (error) {
   console.log(`  ❌ [${currentIdx}/${total}] ${stockNumber}: 錯誤 - ${error.message}`);
   failCount++;
   failedStocks.push({ stock: stockNumber, url: url, error: error.message });
  }

  // 隨機延遲
  const delay = Math.floor(Math.random() * 301) + 300;
  await page.waitForTimeout(delay);
 }

 // Worker 函數
 const workers = [];
 for (let i = 0; i < MAX_CONCURRENCY; i++) {
  workers.push((async () => {
   const page = await browser.newPage();
   await page.waitForTimeout(i * 500);

   while (queue.length > 0) {
    const stockNumber = queue.shift();
    if (stockNumber) {
     await processStock(page, stockNumber);
     if(++checkpointCount%100===0) saveCheckpoint();
    }
   }
   await page.close();
  })());
 }

 try { await Promise.all(workers); } finally { await browser.close(); }
 saveCheckpoint();

 // 輸出統計資訊
 console.log('\n\n=== 處理完成 ===');
 console.log(`✅ 成功: ${successCount} 個`);
 console.log(`❌ 失敗: ${failCount} 個`);
 console.log(`⏭️ 跳過: ${skippedCount} 個（已有資料）`);
 console.log(`📊 總計: ${stockNumbers.length} 個股票\n`);

 if (failedStocks && failedStocks.length > 0) {
  console.log('=== 失敗清單 ===');
  failedStocks.forEach((item, index) => {
   console.log(`${index + 1}. ${item.stock} - ${item.error}`);
  });
  console.log('');

  fs.writeFileSync(failedListFile, JSON.stringify(failedStocks, null, 2), 'utf8');
  console.log(`📋 失敗清單已儲存到: ${failedListFile}\n`);
 } else if (fs.existsSync(failedListFile)) {
  fs.unlinkSync(failedListFile);
 }

 if (successCount > 0) {
  fs.writeFileSync(outputFilePath, JSON.stringify(result, null, 2), 'utf8');
  console.log(`💾 結果已儲存到: ${outputFilePath}`);
 } else {
  console.log('\n⚠️ 沒有任何股票成功取得資料，跳過寫檔（可能為非交易日）');
 }

})();
