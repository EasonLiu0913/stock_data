# 每日資料監控中心（B → A → C）

以 `DATA_COMPLETENESS_CHECKLIST.md` 的 P0 10、P1 4、P2 7 項為核心，額外上游與網頁另計。資料狀態與 GitHub Actions 的 run conclusion 是兩條獨立軸；綠色 workflow、檔案存在、HTTP 200 均不是資料 PASS。

## B：頁面與資料契約

- 路徑：`public/daily-data-monitor.html`，首頁 registry 管理入口。支援任意日期、已保存日期、前／下一交易日、最新／進度／正式總驗收、未完成篩選，以及手機版。
- `scripts/build_daily_data_monitor.js` 讀取 main 的指定日期資料及既有正式品質 validator、驗收收據。使用 TWSE 日曆，美股獨立日期。來源版本與檢查時間逐份保存；不將目前可取得的重驗結果宣稱為當時盤前原始資料。
- 既有 Pages 每次部署刷新今日與最近兩個交易日的小型 progress 報告。額外源檔採精確日期 sparse checkout，只作驗證，禁止加入公開 artifact 的整個資料根。網站候選 JSON 與實際部署 Run 分開。
- `public/data/daily-monitor/index.json` 記錄有報告的日期與類型；`progress_YYYYMMDD.json` 與 `final_YYYYMMDD.json` 分開，無歷史報告顯示未驗證。最終報告歸檔於 main（C）。早期日子的歷史重驗明示檢查時間，絕不回填偽造當時報告。
- 最新 Actions metadata 只是 workflow 最近 Run，不宣稱該 Run 的 target_date 等於所選交易日；有正式收據 Run ID 時另外列出。排程時間為 cron 原定時間，不保證實際開始或有效目標日；使用既有下游、日期鎖與重試，不新增每來源的 polling workflow。
- PASS 只在日期、內容及適用驗證門檻通過時；可接受的重要股品質下限明示限制。PARTIAL/MISSING/FAILED/UNVERIFIED/NOT_DUE/BLOCKED/NA 均不計作 PASS。未知年份休市日曆 fail closed。
- 原定每日總驗收時限為次日台灣時間 09:31；時限前的資料未到不視為失敗，收據／來源資料存在但缺內容證據也不視為 PASS。

## A、C

A 擴充既有共用摘要，區分已完成、正常等待／跳過、品質部分、真正失敗；保留現有 gate。C 擴充既有 Scheduled Workflow Outputs 稽核，保存單日總驗收、明確判定結果，不建立每資料源的重複排程。所有 YouTube 上傳鎖及既有生產途徑不變。
