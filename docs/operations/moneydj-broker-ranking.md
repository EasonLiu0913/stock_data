# MoneyDJ 券商分點進出金額排行

- 來源：[MoneyDJ](https://www.moneydj.com/Z/ZG/ZGB/ZGB.djhtm)，不加追蹤參數。專案使用者已確認取得自動擷取及資料儲存授權（2026-12-31）；若授權被撤回，請停用此 workflow。
- 台灣時間每小時第 17 分（每日 24 個排程機會、含假日），也可手動執行。程式、測試或 workflow 本身的 main push 另觸發部署驗證；資料 push 不觸發本 workflow，不呼叫 Pages 或影片流程。GitHub 排程可能延遲。
- 來源日期只採用 `tr#oScrollHead div.t11` 的資料日期，不使用執行日作檔名或交易日推定；假日依舊抓取並比對。
- 2026-12-31 實際頁面 DOM（資料日期 2026/12/30）確認買超/賣超各 30 筆、仟元、券商名稱/買進金額/賣出金額/差額。部分差額與買賣金額相減差一仟元，保留原值並接受 ±1。券商及分點代碼取自來源連結 a/b，16 位編碼保留原始識別語義（轉大寫），不推測成正式券商代號。
- 只接受完整 60 筆且日期、欄位、方向、排序、數字、唯一識別碼、差額通過驗證。若網站改版或排行數量改變，需人工重新確認，不降級接受。
- `data_moneydj/broker_ranking/YYYYMMDD.json` 保存來源日期、來源 URL、仟元單位、買賣超排行、觀察時間及 hash。SHA256 只涵蓋 schema version、來源日期、單位、固定順序的正規化排行欄位；不含觀察時間。相同內容不寫檔；不同內容以較新有效觀察覆蓋；新增日期另建檔。已存在但無法驗證的檔案保留並報錯。
- 暫存候選快照與 Git 工作目錄分離；原子寫入；獨立 concurrency 不取消執行中的 writer。推送前重新取得 main，最多四次重試，永不 force push。僅 stage 當日檔案。
- 網路暫時性錯誤及指定 5xx 最多三次，其他 HTTP 或結構驗證錯誤當輪立即停止、不規避限制，下一個排程再檢查。HTTP 403/429 不在同輪重試。
- 容器為官方 Playwright 1.57.0 noble；runner ubuntu-24.04；Node 24；不另外下載瀏覽器。回歸測試 `node --test tests/moneydj_broker_ranking.test.mjs` 每次執行，包含 Chromium DOM 測試。
- 驗收：Actions 日誌需顯示 VALIDATED（buy=30 sell=30）、SHA256 與 ADDED/UPDATED/UNCHANGED/STALE；如有 commit，確認 main 同日 JSON 及歷史。不以綠燈單獨代替資料驗收。
