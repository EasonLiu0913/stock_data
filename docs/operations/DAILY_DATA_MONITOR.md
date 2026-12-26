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

A 在既有核心與額外主要來源工作流程的原 job 末尾加入只讀共用摘要，不新增 job、不更改爬取條件、原 gate 或重試。目標日期從該 job 的既有 outputs／明確手動日期取得；無法確定時顯示未驗證。本機工作區未證明與 HEAD 相符時不得顯示綠燈。實際 main 驗收以 B 為準。

C 擴充既有 Scheduled Workflow Outputs，沿用 1303 分鐘補償及新增名義時間 09:31 的 fallback，保留原輸出稽核。日期已到次日 09:31 才寫 final；未到期為 progress。正式驗收要求適用核心 21 項與必要額外 TWSE 行情、T86、TAIFEX 外資期貨通過，其他額外項目獨立顯示。先保存報告／Commit，再對未完成回傳失敗，保留證據；相同內容指紋不重複 commit。以既有 Pages workflow 發布報告，無需另建每個資料源的排程。

第一次定時正式總驗收會有界重驗前 7 個交易日，之後不重複初始化。手動稽核可指定 `target_date=YYYYMMDD` 與 `history_sessions=0..10`；較早日期只建立當下重驗的 progress，不宣稱當時已發布。頁面若部署報告未取得任何 Actions metadata，首次載入時自動向公開 API 查一次（不定時輪詢），失敗仍保留資料驗收狀態。所有 YouTube 上傳鎖及既有生產途徑不變。

## 日期專屬雙證據（2026-12-24）

- 每列直接顯示指定日期的實際資料路徑及不可變來源版本。另列確實把該資料版本提交至 main 的成功 Job，連結包含 Run ID、Job ID、提交 SHA。若整體 Run 隨後因其他 Job 失敗，明示整體 Run 結論，不能抹去已成功提交的 Job。
- `proof_YYYYMMDD.json` 僅接受來源日期、row ID、實際檔案路徑、Git blob SHA、實際提交 SHA、成功 Job 日誌的 main push 目的 SHA 一致的證據。資料已補抓或修改後，舊版本 Run 不再顯示為目前版本證據。未取得日誌、手動寫入或尚未核對時顯示未確認，不以最近 Run 或時間猜測。
- 既有總驗收 job 取得只讀 Actions 日誌，補充同日證據，無新增排程、無爬蟲重跑或廣泛權限；既有 Pages 直接顯示歸檔證據。既有資料品質 gate 保持不變；日誌取不到不使資料本身變成缺失。

## P2-04 覆盤缺漏補做（2026-12-26）

- 2026-12-24 的兩輪補償排程（51443783026、51448072727）在台灣時間早上啟動，舊版以補償後預定時間判定 WAITING_DATA，實際覆盤 job skipped。12/25 休市再跳過；不是 V1／V2 缺少。
- 覆盤排程保留提前 1303 分鐘的兩輪，增加無補償 22:30、23:09 兩輪，並只在覆盤 workflow／planner 程式變更時額外啟動。資料寫入不會再觸發本 workflow。所有觸發共用既有 writer concurrency。
- 自動選擇最近 7 個已收盤（台灣時間 13:30）TWSE 交易日，優先補做最新已發布覆盤之後的缺漏（依交易日由早到晚，以保留前一日市場環境），再查較早缺漏；只選 P0-09、P2-01、P2-02、P2-03 正式驗收 PASS 的交易日；休市仍可補做，未收盤或未知日曆不選，缺品質資料列出原因並在下一輪重驗。每輪只補一日，已通過 P2-04 及四份 replay 檔案不重跑；手動日期沿用明確指定方式。更早的歷史缺漏可手動指定。資料準備合格後仍須經原本覆盤／策略驗證、正式 P2-04 共同樣本驗收及 main push 才算成功。
- 覆盤只讀原始預測，歷史補盤不重建盤前預測；歷史補做不得讓比較、產業因子、量能或環境研究的 latest manifest 日期倒退。所有預測 PIT 規則與 YouTube 上傳鎖不變。
