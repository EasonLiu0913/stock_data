# 2026 個股期貨結算日連動研究

本熱力圖整合在 `public/stock-futures-expiry-study.html#heatmap`，與原本的月度結算行情分頁共存。採用 2026 年實際到期普通股 254 檔、2,970 股票月份、44,550 股票日，不納入 ETF。畫面以 Spearman rank correlation 逐股計算 21 個指標，分同日／隔日，原始漲跌／大盤超額／絕對日漲跌；多空震盪按 D−1 TAIEX 收盤、MA20、MA60 分類。單股日配對不代表獨立事件，全年只有12個結算月，研究不含成本或因果驗證。

## Source snapshots

- 原始結算行情 GitHub commit `5679ecf100ea5a83406590a71f2ebebfe7fdf828`；基礎市場圖及上市備援資料 `6d5588410c6d3321d44964bc9a6c31a91c985bd5`。
- TWSE T86、TPEx 法人原始日報按日期驗證：上市180/180、上櫃166/180份。缺原始表或個股列者不補零。
- [TAIFEX 大額交易人資料下載](https://www.taifex.com.tw/cht/3/dlLargeTraderFutView) 的12個實際結算窗口，契約代碼及名稱一致、全月份以及交易人類別0；前5、10大買賣方分別排序，不代表同一組人的淨多。D0全月份資料不含當月到期契約。
- Provisional margin: TWSE180/180份，上市融資與融券今日減前日餘額；上櫃未納入，不假設零。各月明細 JSON 保留原始日期、URL及雜湊。

## Reproduction

`scripts/build_stock_futures_expiry_heatmap_2026.py` 是本次凍結研究的可重現計算程式，不是每日爬蟲。於研究暫存資料夾執行 (Python numpy/pandas/scipy)。資料夾結構：

- `upload/stock-futures-expiry-data-202601.json` ... `202612.json`：上述原始 public 檔案。
- `research/data_twse_market_chart_market_chart.json`：上述固定 commit 的 data_twse_market_chart/market_chart.json。
- `research/institutional/{TWSE,TPEx}-YYYYMMDD.json`：{date,market,url,sha256,data:{code:[foreign,trust,self,hedge,total]}}，單位股；TWSE欄位索引4,10,14,17,18；TPEx 4,13,16,19,23。
- `research/margin/YYYYMMDD.json`：{date,url,sha256,data:{code:[融資前日,融資今日,融券前日,融券今日,融資限額,融券限額,資券互抵]}}，張。
- `research/large-trader/202601.csv` ... `202612.csv`：TAIFEX 大額交易人各月實際15交易日窗口之原始CP950 CSV。

程式輸出到 `heatmap/out/`，replay 須先核對來源 SHA 與日期覆蓋；缺值為 null。保留同窗、同契約的價格變化，不將轉倉接續成同契約；D0與D+1的近月OI變化不作比較。逾關聯門檻不代表預測有效，其門檻是 n≥115、兩半年度各≥25、全年 |ρ|≥0.35、半年 |ρ|≥0.20且同向；分行情不授標籤。程式以 scipy 獨立核驗2330、2449的每組係數。

發布前 `node scripts/test_stock_futures_expiry_heatmap_2026.js` 驗證資料與 UI 狀態，舊結算頁月度 JS 保持不變。使用 canonical deploy-pages.yml；不另建 Pages 或其他上傳流程。
