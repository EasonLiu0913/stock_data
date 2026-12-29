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


## P2-05 → P2-06 → P2-07 精確日期依賴流程（2026-12-26）

- 12/24 Facts 61 檔、6/6 來源已寫入，但舊 workflow 未自動產生 S01；AI 撰寫排程暫停，沒有同日 pending，發布流程曾誤選 12/25 休市日。P2-07 舊版分析存在不等於 FINAL。
- Facts 原補償三輪保留，加 22:40／23:10 台灣時間無補償備援。未指定日期的觸發由 `scripts/daily_gainers_pipeline.js plan-facts` 在最近 7 個已收盤 TWSE 交易日選有完整來源且未有合格 Facts/S01 的最新日期；精確手動及 caller 日期優先，不選休市或盤中。晚到來源會以同日重驗。沒有候選就 no-op，不重爬已取得的來源。使用既有 deterministic builder、6/6、官方 numeric verifier；語意未改的 Facts 保留原始 bytes，S01 必須綁定指定日期的原始 10 路徑與 SHA256，Facts 及 PASS 收據同一 commit，失敗不發布假 PASS。每輪最多一日，保留既有 P2 receipt pilot 的原始來源／Run 綁定。
- ChatGPT 分析專用排程沿用既有研究方式，不包含影片、不新增付費 API。只處理 S01 已通過且新聞或 AI 候選缺漏的日期；研究時使用相符的公開證據、完整股票順序、現行 contract，保留真實證據強度，沒有明確催化時不能杜撰。候選攜帶 `source_facts_sha256`、`source_news_sha256` 以綁定實際 Facts 與新聞內容，不重寫已合格資料。分析是盤後事後研究，不能作為事前預測。既有影片及 YouTube 安全鎖保持不變。
- Publisher 只消費同日已通過 S01、新聞及 AI 候選的資料，不再自行重建 Facts。精確 pending push 立即發布，既有四個晚間／晨間排程同樣只找已收盤未完成日期；不將最新檔案或休市日當作目標。原有 legacy pending 仍須舊語意 snapshot gate；新候選兩個 SHA 必須同時相符。每次重新同步 main 後再次檢查 S01、候選、Facts、新聞 SHA，驗證新聞／AI schema、Unified 與 FINAL summary 來源和覆蓋後一併 commit。完整且內容相符的日期不重跑。
- P2-05 理由分辨來源不全、缺 S01、收據雜湊不同；P2-06 分辨等待 S01、等待新聞研究、等待 ChatGPT 候選、等待驗證發布或候選過時；P2-07 保留正式上游驗收 gate。其證據仍是目標日期的真實檔案、實際成功 producer Action 和獨立 S01 Run，不以最新 green Action 代替。歷史正式驗收報告維持其檢查時間，不假造舊日結果。

## MI_INDEX 晚到時補做 5% 清單（2026-12-29）

- 12/28 富邦 SMA 於 20:50 已有 1,390/1,395 檔，但正式 gate 因當日 TWSE MI_INDEX 尚缺而拒絕。MI_INDEX 原 14:30 排程晚約 634 分鐘，次日 01:08 才寫入；SMA 下一輪 02:25 才通過並產生 37 檔清單。
- MI_INDEX 成功寫入 main（或已驗證同日檔案存在）後，檢查最新 main 的同日 SMA checkpoint 與清單、market-summary 是否缺少。只在機會成立時直接呼叫既有 `daily-gainers-over-5.yml`，明確傳入來源 target_date 和 `mi_index_recovery: true`。不重新爬取富邦，不新增 cron 或 dispatch。
- 既有清單 workflow 的 concurrency 內再次 checkout 最新 main，使用原 `sma_incremental_plan.js`／`sma_quality_gate.js`，正式日曆、同日官方成交值、整體覆蓋 ≥95%、核心股全數、重要股覆蓋 ≥98% 原封不動。缺資料、異日、品質未過、兩份下游檔案均已存在均安全跳過；若資料後來由 SMA 先完成，也不重複產生。此檢查不修改 SMA 或交易日曆，原 SMA 流程仍負責其維護。
- 通過才沿用原清單產生、摘要 validator、main commit 和 Pages 發布路徑；Facts/S01/AI、預測 PIT 與 YouTube 上傳鎖不變。須以實際清單、成功 producer job 和日期確認完成，而非綠燈。
