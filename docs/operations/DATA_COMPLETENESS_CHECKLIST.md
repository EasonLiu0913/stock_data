# TAIWAN STOCK｜指定交易日資料完整性檢查 v1.0

版本：v1.0（2026-12-04）
適用：ChatGPT、整點 Agent、半點 Agent、本機 Codex。

## 1. 任務設定與使用方式

- TARGET_DATE：由使用者指定 YYYYMMDD，支援單日、多日或連續區間。
- Repository：https://github.com/EasonLiu0913/stock_data
- Branch：main
- Timezone：Asia/Taipei
- 預設模式：完整性檢查＋缺漏修復＋重新驗證；若使用者指定僅檢查，禁止寫入或派送。

簡短指令範例：「請按照 docs/operations/DATA_COMPLETENESS_CHECKLIST.md 檢查 20261203 的資料完整性，執行必要修復與重新驗證，更新 21 項 Checklist。」

## 2. 執行原則

1. 從最新 main 開始，確認台灣交易日及各來源正常發布時間，不依賴歷史報告直接判定。
2. 一次盤點全部 21 項，不因第一項錯誤停止。
3. 讀取最新 Workflow、資料目錄、驗證程式及實際資料；Workflow Success 或檔案存在不等於完整。
4. 同時核對 Run、Job Log、資料 Commit、實際檔案及內容。
5. 股票清單、數量、分批均動態取得，不寫死歷史數量；正式上市股票分析範圍仍為 TWSE，不因 TPEx 上游資料檢查擴張。
6. 多日期獨立驗證，不以單日成功代表全部成功。
7. 優先使用既有 Workflow、Validator 與回填機制；保留正常資料、Checkpoint、重試、分批及 Commit 機制。
8. 保留所有 YouTube 安全鎖，禁止實際上傳。

## 3. P0｜原始市場資料（10 項）

- [ ] P0-01｜TWSE 融資融券
- [ ] P0-02｜TWSE 融資維持率
- [ ] P0-03｜TPEx 每日行情
- [ ] P0-04｜TPEx 融資融券
- [ ] P0-05｜國泰券商分點（原富邦券商分點）
- [ ] P0-06｜國泰券商交易（原富邦券商交易）
- [ ] P0-07｜TWSE T86 法人資料（原富邦法人資料）
- [ ] P0-08｜MoneyDJ／TWSE 36 項排行（原富邦36項排行）
- [ ] P0-09｜TWSE 官方價量／SMA（原富邦價量／SMA）及 failedList
- [ ] P0-10｜TAIFEX 選擇權

驗證標準：

- 檔案存在、檔名及內部日期一致、已 Commit 至 main。
- 檢查空資料、缺欄位、重複、null、異常值及當日動態股票清單覆蓋率。
- 國泰股票及券商視角依原規格驗收；TWSE T86 法人達現行覆蓋率規格；MoneyDJ／TWSE 排行 36/36 按實際日期各項驗收。
- SMA 檢查 failedList、缺少股票、價格及必要均線；保留成功資料，只分批重試失敗或缺漏股票，不無故重抓全部。
- TAIFEX 核對指定交易日及正確交易時段。

## 4. P1｜外部市場資料（4 項）

- [ ] P1-01｜市場新聞
- [ ] P1-02｜市場風險快照
- [ ] P1-03｜外部市場指標
- [ ] P1-04｜VIX 指數

驗證標準：

- 新聞發布時間、日期、時區、有效來源正確。
- 市場風險快照已定稿而非 preliminary。
- 外部市場指標符合最新正式規格的全部必要來源，達 FINAL。
- 核對 ADR、美股指數、VIX 及其他指標的市場交易日、時差、夏令時間、假日與跨日交易。
- 不以台美日期必須相同為標準；依實際交易時段、發布時間及下游使用時間判定。
- 不引用決策時間之後發布的資料，不以舊資料冒充當日資料。

## 5. P2｜下游衍生資料（7 項）

- [ ] P2-01｜Market Environment
- [ ] P2-02｜股票預測 V1
- [ ] P2-03｜股票預測 V2
- [ ] P2-04｜股票預測覆盤比較
- [ ] P2-05｜AI Facts
- [ ] P2-06｜AI Analysis
- [ ] P2-07｜Unified Analysis

### Market Environment
確認必要上游通過、股票清單、日期、來源引用及完整性；執行正式 Validator，preliminary 不得視為 FINAL。

### 股票預測 V1／V2
核對預測日期、目標交易日、模型版本、輸入及原始決策時間的資料可用性。歷史回填必須無前視偏差；補算結果與實際發布紀錄分開，不使用目標交易日收盤後資料回頭預測該日。

### 股票預測覆盤比較
核對 V1/V2 與實際行情日期、實際結果已發布且完整；不覆寫原始預測。目標交易日尚未結束標 NOT_DUE。

### AI Facts
確認所有必要來源、完整率、股票數、日期及 Schema；依現行正式規格（例如 6/6）驗證 Workflow 與 Validator。

### AI Analysis
Facts 通過必要驗證；逐股獨立非模板分析，核對新聞、產業資訊、來源真實性、資料可用時間、股票覆蓋率及正式 AI Validator。保留既有 VERIFIED 股票。

### Unified Analysis
確認 AI Analysis 與必要上游完成；核對 Schema、日期、股票數、來源 SHA、完整性、正式驗證及最終 Commit。

## 6. 額外上游依賴

核心 21 項不代表全 Repository。依最新 Workflow 與依賴關係額外檢查 TWSE 每日行情及加權指數、TWSE T86 三大法人、TAIFEX 外資期貨未平倉及其他必要期貨、TDCC 集保股權分散、MOPS 公開資訊，以及其他 Market Environment、預測與 Facts 的必要來源。

額外缺漏獨立列示，不得忽略，不任意改變核心 21 項分母。依資料實際發布頻率驗證，不要求非每日來源每日產生新檔。

- **X-10｜00406A 期貨／選擇權部位**（2026-12-29 起）：獨立於 X-07 主動式 ETF 資金流向。指定交易日檔案 `data_active_etf_flow/derivatives/00406A/YYYYMMDD.json` 必須通過中信投信來源、ETF 代號、實際日期、資產／單位數／NAV、部位口數／權重及合計驗證。休市及啟用前不適用；未發布不得用前日檔案取代。追蹤資料檔案的版本與實際成功提交該版本的 Action，不以後續跳過重抓的成功 Run 取代。排程維持台北 13:31、19:05、22:35；不改核心 21 項分母。

## 7. 歷史回填與防前視偏差

區分資料所屬日期、原始發布時間、實際可取得時間、爬取時間、Git Commit 時間及預測／分析決策時間。現在存在不代表當時可取得。

無法取得歷史真實快照或證明當時已發布時，不得使用最新資料冒充歷史、不偽造快照、不標 PASS；說明限制，標 BLOCKED 或 UNVERIFIED。

## 8. 缺漏修復及 Workflow 執行

1. 完整盤點後建立缺漏、失敗、日期不符清單。
2. 查同日期同用途是否已有排隊或執行中 Workflow，避免重複派送。
3. 優先修復 P0、P1 及必要依賴，使用既有日期指定回填 Workflow 明確傳入 TARGET_DATE。
4. 多日或大量股票使用 Plan、動態分批、Checkpoint、重試、資料 Commit，降低來源封鎖風險。
5. 失敗先讀 Job Log 找根因；程式修改採最小必要範圍並驗證回歸。
6. 使用最新 main 重新觸發修復後的 Workflow。
7. 上游達到各下游必要條件才派送相應 P2；無關缺漏不阻塞已具備條件的下游。
8. 取得最新 Recovery Run ID、Job Log、Commit SHA、Validator 結果。
9. 排隊／執行中只能標 QUEUED／RUNNING，不提前勾選。
10. 權限不足時說明具體限制，提供 Workflow 名稱、連結、必要參數，不宣稱已操作。

## 9. 統一狀態

| 狀態 | 定義 |
|---|---|
| PASS | 完整、日期正確、必要驗證通過 |
| PARTIAL | 部分資料，未達完整要求 |
| MISSING | 應有資料但檔案不存在 |
| FAILED | 執行或驗證失敗 |
| QUEUED | 已成功派送，等待執行 |
| RUNNING | 執行中 |
| BLOCKED | 上游、來源或其他限制阻塞 |
| UNVERIFIED | 證據不足 |
| NOT_DUE | 尚未到正常發布／執行時間 |
| N/A | 依交易日曆及正式規格不適用 |

只有 PASS 勾選。NOT_DUE、N/A 不屬失敗，也不計入 PASS；多日所有適用日期皆 PASS 才可勾選，且至少有一個適用日期。

## 10. 固定回報格式

### 整體進度
列出檢查日期、台灣檢查時間、main SHA、P0 X/10、P1 X/4、P2 X/7、核心 X/21 及百分比、額外缺漏、未到發布時間、阻塞原因。使用三組進度條與逐項勾選 Dashboard（介面支援時），否則用文字表格。

### 21 項完整性 Checklist
| 編號 | 資料項目 | 各指定日期狀態 | 驗證結果及覆蓋率 | 最新 Run ID |
|---|---|---|---|---|

完整列出所有 21 項，已完成項目也不得省略。各日期獨立列示狀態。

### 資料證據
實際檔案路徑、內部日期、筆數及覆蓋率、Actions Run ID 與連結、資料 Commit SHA 與連結、Validator、關鍵 Job Log、未通過具體原因。

### 本輪修復
已修正問題、修改檔案、Commit、派送 Workflow、Recovery Run ID、修復前後差異、回歸驗證。未實際執行不得列為完成。

### 剩餘工作與接續點
未完成項目、執行中的 Workflow、下次需查 Run ID、根因、下一個可執行的下游 Workflow。

使用者輸入「繼續」時，按最新 Checklist、Recovery Run ID、main SHA、未完成項目接續。已 PASS 且來源 SHA 未變更、驗證條件仍有效者可重用證據，不重抓全部。

## 11. 完成條件

正常全部適用交易日的目標：P0 10/10、P1 4/4、P2 7/7、核心 21/21 PASS；所有必要額外依賴驗證通過，無日期錯置、必要缺漏、前視偏差、不必要重複爬取、偽造歷史快照及 YouTube 實際上傳。

若有 NOT_DUE 或 N/A，保留固定分母及真實 PASS 數，另外說明適用項目的完成情形，不將其當成失敗或強制補抓。

未達條件時保留真實進度與原因，不提前宣告全部完成。

收到指定日期後直接依本規範執行檢查及授權範圍內的修復。

## 12. 第九批增量稽核紀錄｜2026-12-07（20261204）

不替代永久規範；前批10/21僅為接續基準，本輪未新增 PASS。未重驗不代表前批失效。

| ID | 本輪狀態 | 證據／限制 |
|---|---|---|
| P0-01 | UNVERIFIED | 3714 CSV 9061+784-482-3=9360 張；未獨立核對 TWSE |
| P0-02 | PARTIAL | 1423,1439,1525,2431,6655,7732 缺價 |
| P0-03 | UNVERIFIED | 本輪未重驗 |
| P0-04 | UNVERIFIED | 本輪未重驗 |
| P0-05 | UNVERIFIED | 本輪未重驗 |
| P0-06 | RUNNING | 47676613495 / 146167780602；初始化9步 PASS，爬取中 |
| P0-07 | UNVERIFIED | 本輪未重驗 |
| P0-08 | UNVERIFIED | 本輪未重驗 |
| P0-09 | PARTIAL | 0053,00421A,00422A,00423A,00425A,009830,009834,009835,2431 |
| P0-10 | UNVERIFIED | 本輪未重驗 |
| P1-01 | UNVERIFIED | 發布時點未重驗 |
| P1-02 | UNVERIFIED | 94 articles，risk 60，FINAL與來源版本未驗 |
| P1-03 | UNVERIFIED | 本輪未重驗 |
| P1-04 | UNVERIFIED | 本輪未重驗 |
| P2-01 | UNVERIFIED | cutoff 前 environment blob 缺失 |
| P2-02 | BLOCKED | prediction_allowed=false |
| P2-03 | BLOCKED | prediction_allowed=false |
| P2-04 | BLOCKED | 不得冒充原始預測 |
| P2-05 | UNVERIFIED | 本輪未重驗 |
| P2-06 | UNVERIFIED | 本輪未重驗 |
| P2-07 | UNVERIFIED | 本輪未重驗 |

- PIT 47678803460 / 146174758627：forecast=20261204、base=20261203、cutoff=2026-12-04 09:00 Asia/Taipei；UNVERIFIED、prediction_allowed=false；No pre-cutoff news blob；artifact 0。14 candidates: unchanged 4, changed 1, missing 3, unverified 6。anchor 864fa6fb1005eefb7d8453509c62cfa8699d010c。
- f3abbd3ca12fac774177216f41267d394e8157d1 修正失敗證據保存；e01fdd16031f5602999b518ef5ddf35911577bf3 觸發 Recovery 47680513884 / 146180225942 RUNNING；勿重複派送。
- 接續查正式子 Run、artifact、官方交易狀態、估值規則、3714 官方餘額、risk FINAL 與來源 SHA。不得填零或偽造歷史快照。本輪未修改交易資料、預測或 YouTube workflow；保留所有上傳安全鎖。

## 13. 第十批增量稽核｜2026-12-07（20261204）

前批10/21僅為接續基準；本輪無新增正式 PASS。

| ID | 本輪狀態 | 證據／限制 |
|---|---|---|
| P0-01 | UNVERIFIED | 3714 CSV 9360 張；TWSE MI_MARGN 原始回應無法取得 |
| P0-02 | PARTIAL | 官方 MI_INDEX 5 檔收盤 --，2431 無列；修正 b39c4a6，待回歸 |
| P0-03 | UNVERIFIED | 本輪未重驗 |
| P0-04 | UNVERIFIED | 本輪未重驗 |
| P0-05 | UNVERIFIED | 本輪未重驗 |
| P0-06 | RUNNING | 47676613495，尚無 artifact |
| P0-07 | UNVERIFIED | 本輪未重驗 |
| P0-08 | UNVERIFIED | 本輪未重驗 |
| P0-09 | PARTIAL | 009834=15.30、009835=15.22；其餘7檔官方報表未找到，不推斷停牌 |
| P0-10 | UNVERIFIED | 本輪未重驗 |
| P1-01 | UNVERIFIED | 94 articles；歷史回填 |
| P1-02 | UNVERIFIED | risk 60，94 articles；未驗來源版本 |
| P1-03 | UNVERIFIED | 12/04 external final 5/5，其他日期未重驗 |
| P1-04 | UNVERIFIED | 本輪未重驗 |
| P2-01 | UNVERIFIED | 無 cutoff 前 environment blob |
| P2-02 | BLOCKED | 正式 artifact prediction_allowed=false |
| P2-03 | BLOCKED | 同上 |
| P2-04 | BLOCKED | 不得冒充原始預測 |
| P2-05 | UNVERIFIED | 本輪未重驗 |
| P2-06 | UNVERIFIED | 本輪未重驗 |
| P2-07 | UNVERIFIED | 本輪未重驗 |

- PIT 47680989997 / 146181748832：44/44 tests PASS，job FAILED；artifact 16000368534 已下載解壓且 SHA256 e5ca37652a12012858e3e32e74a90846c8d3ad1ef085b773efb8434826fc8b7b 一致。inventory UNVERIFIED、prediction_allowed=false；error No pre-cutoff news blob。證據保存修復通過，不解除預測 gate。
- 官方行情：https://www.twse.com.tw/exchangeReport/MI_INDEX?date=20261204&response=html&type=ALLBUT0999 。1423=21股、1525=1股，1439/6655/7732=0股，均無收盤價；2431無列。0053、00421A、00422A、00423A、00425A、009830、2431 未找到行情列，需查正式交易狀態。
- b39c4a6c7078533676f36dc7395ab9984f553136：缺少納入估值之融資部位價格時，正式 numerator/maintenanceRatio=null，保留 observedNumeratorSubtotal；尚未執行新程式回歸或重算。不得將未驗證價格作正式收盤價。
- risk blob f4df606c63fa2d5fab847c9a3fbc13d0d5733462，news blob ad7ad0da4a20f8cb1ff0320fe527dca50b4d8d21，external blob 19bd9dffbbac88f480a47bf7fe0702960a81393c；事後快照不得用於開盤前預測。
- 接續：驗證新程式及下游 null 相容性、正式估值規則、3714官方餘額、SMA上市狀態、券商交易、風險來源版本及PIT。保留全部 YouTube 安全鎖，未觸發上傳。

## 14. 第十一批實作接續紀錄（20261204）

前批10/21僅供接續；本輪不新增資料 PASS。

| ID | 本輪狀態 | 證據／限制 |
|---|---|---|
| P0-01 | UNVERIFIED | 3714 repository 9360 lots; independent official check pending |
| P0-02 | RUNNING | Recovery 47682065714; 6 valuations unresolved; tests pending |
| P0-03 | UNVERIFIED | prior evidence not rechecked |
| P0-04 | UNVERIFIED | prior evidence not rechecked |
| P0-05 | UNVERIFIED | prior evidence not rechecked |
| P0-06 | RUNNING | 47676613495 |
| P0-07 | UNVERIFIED | prior evidence not rechecked |
| P0-08 | UNVERIFIED | prior evidence not rechecked |
| P0-09 | PARTIAL | 9 failedList securities unresolved |
| P0-10 | UNVERIFIED | prior evidence not rechecked |
| P1-01 | UNVERIFIED | prior evidence not rechecked |
| P1-02 | UNVERIFIED | risk snapshot source revisions not certified |
| P1-03 | UNVERIFIED | prior evidence not rechecked |
| P1-04 | UNVERIFIED | prior evidence not rechecked |
| P2-01 | UNVERIFIED | PIT evidence incomplete |
| P2-02 | BLOCKED | prediction_allowed=false |
| P2-03 | BLOCKED | prediction_allowed=false |
| P2-04 | BLOCKED | original prediction evidence incomplete |
| P2-05 | UNVERIFIED | not rechecked |
| P2-06 | UNVERIFIED | not rechecked |
| P2-07 | UNVERIFIED | not rechecked |

- b3786511b19f1048b5005b7097c9b88aa72bccbf：Article54-inspired evidence-gated valuation；b98199ccec46f2c7dda974b5a4b890ec618e0a2a：15 tests；f13126f02e69a9ffae7589aa611f88401911f076：正式 workflow 整合測試、日期證據檔、品質 gate；098c09134a600a9197a44030fe13d2c2953c5d77：重新計算請求，Recovery 47682065714 RUNNING。
- 15 tests 尚未取得實際執行結果；6檔官方替代估值尚未取得。GitHub code search maintenanceRatio / twse_margin_maintenance / marginMaintenance 無結果，不能確認全下游 null 相容性。不得將最後揭示價直接作為法規估值；證據檔需獨立查證。
- 接續取得子 Run、測試 log、重算資料 commit，驗證下游、SMA、3714、券商交易、risk 與 PIT；保留所有 YouTube 安全鎖。

## 15. 第十二批接續紀錄（20261204）

前批10/21僅供接續，本輪未新增資料 PASS。

| ID | 本輪狀態 | 證據／限制 |
|---|---|---|
| P0-01 | UNVERIFIED | 3714 official independent check pending |
| P0-02 | RUNNING | 47682449298 / 146186425414 checkout; old ratio 142.57595013944768 with 6 missing prices |
| P0-03 | UNVERIFIED | prior evidence not rechecked |
| P0-04 | UNVERIFIED | prior evidence not rechecked |
| P0-05 | UNVERIFIED | prior evidence not rechecked |
| P0-06 | RUNNING | 47676613495 / 146167780602 |
| P0-07 | UNVERIFIED | prior evidence not rechecked |
| P0-08 | UNVERIFIED | prior evidence not rechecked |
| P0-09 | PARTIAL | 9 unresolved SMA |
| P0-10 | UNVERIFIED | prior evidence not rechecked |
| P1-01 | UNVERIFIED | prior evidence not rechecked |
| P1-02 | UNVERIFIED | source version verification pending |
| P1-03 | UNVERIFIED | prior evidence not rechecked |
| P1-04 | UNVERIFIED | prior evidence not rechecked |
| P2-01 | UNVERIFIED | PIT source evidence incomplete |
| P2-02 | BLOCKED | prediction_allowed=false from prior PIT |
| P2-03 | BLOCKED | same |
| P2-04 | BLOCKED | original evidence incomplete |
| P2-05 | UNVERIFIED | not rechecked |
| P2-06 | UNVERIFIED | not rechecked |
| P2-07 | UNVERIFIED | not rechecked |

- Recovery 47682065714 SUCCESS，正式子 Run 47682449298 / 146186425414 RUNNING，checkout 尚未完成；15 tests、重算及資料 commit 尚無結果。不得重複派送。
- 20261204 margin JSON blob 1da43f6f7fcc7798d1599332655226e4818607f2 仍為舊版，ratio 142.57595013944768，無 valuationPolicyVersion，缺價 1423/1439/1525/2431/6655/7732，共1942張。不可視為完整估值。
- 下游初檢 verify_market_environment.js、generate_all_stock_predictions.js、generate_all_stock_predictions_v2.js 未見直接引用 maintenanceRatio；間接依賴及 Dashboard 未驗。官方替代估值證據尚缺，不填零或任意價格。
- 本輪僅更新稽核紀錄，不修改交易資料、預測或 YouTube workflow，保留所有發布安全鎖。

## 16. 第十三批正式回歸驗收（20261204）

| ID | 本輪狀態 | 證據／限制 |
|---|---|---|
| P0-01 | UNVERIFIED | 3714 official independent check pending |
| P0-02 | PARTIAL | 15/15 tests PASS, recalculation and push PASS; six unresolved valuations |
| P0-03 | CARRIED | prior acceptance not rechecked |
| P0-04 | CARRIED | prior acceptance not rechecked |
| P0-05 | CARRIED | prior acceptance not rechecked |
| P0-06 | IN_PROGRESS | 47676613495; data acceptance pending |
| P0-07 | CARRIED | prior acceptance not rechecked |
| P0-08 | CARRIED | prior acceptance not rechecked |
| P0-09 | PARTIAL | 9 SMA unresolved |
| P0-10 | CARRIED | prior acceptance not rechecked |
| P1-01 | CARRIED | prior acceptance not rechecked |
| P1-02 | UNVERIFIED | source revisions pending |
| P1-03 | CARRIED | prior acceptance not rechecked |
| P1-04 | CARRIED | prior acceptance not rechecked |
| P2-01 | UNVERIFIED | PIT evidence incomplete |
| P2-02 | BLOCKED | prediction_allowed=false |
| P2-03 | BLOCKED | prediction_allowed=false |
| P2-04 | BLOCKED | original evidence incomplete |
| P2-05 | UNVERIFIED | not rechecked |
| P2-06 | UNVERIFIED | not rechecked |
| P2-07 | UNVERIFIED | not rechecked |

- Run 47682449298 / job 146186425414：15/15 tests PASS，重算及 push PASS，最後品質 gate 如預期 FAILED（PARTIAL: unresolved valuation）。
- 正式資料 commit cb6bc141afff73ab00c11b23381ecdc6200957fc，blob 663c5476199e52cd3f8102fa5c220107c6add05d；maintenanceRatio=null，numerator=null，observedNumeratorSubtotal=623029983770，denominator=436981120000，valuationPolicyVersion=article54-evidence-v1，六檔共1942張未估值。
- 前批10/21為歷史接續基準，非本輪重新驗收；表內九項 CARRIED 不含仍待3714複核的P0-01。本輪不新增資料 PASS。保持 PIT false 及所有 YouTube 安全鎖。

### 第十三批增量證據及重新計算

- 2431 聯昌減資停止買賣 20261203–20261211；最後交易日 20261202 官方收盤 7.91，691 張對應 5,465,810 元。來源 TWSE 公告 1150023254 索引、公告轉載及官方 MI_INDEX 20261202；官方公告全文未能直接讀取，已保存交叉佐證。估值證據 commit d4d75286181580f63a69975d33b613b7a5d63e91，原始 close 不變。
- 0053 ETF 分割 20261202 停止交易，預定 20261208 復牌，TWSE ETF 公告 https://www.twse.com.tw/zh/ETFortune/announcement?company=A00005&date=20261203&fund=0053&seq=1&type=all 。P0-09 的 0053/2431 原因已辨識，未更改 failedList 或驗證程式。
- 另五檔尚無完整開盤競價基準與申報證據；官方歷史漲跌幅度表檔為 https://eshop.twse.com.tw/zh/product/detail/75ce5fd1ad574df49ad9ff82209ca837 ，尚未取得實際檔案。
- 重新計算請求 b9db9aec0e47b7f37a24884151389c825589a91e；預期未估值六減一，尚待正式子 run 及資料 commit。下游 null、3714、risk、PIT 未完成。本輪無新增正式資料 PASS；未修改 YouTube 或解除發布鎖。

## 17. 第十四批增量稽核（20261204）

- Recovery 47683751867 / 146190518947 尚在 checkout；券商交易 47676613495 尚在 crawl。未重複派送。
- 12/03 MI_INDEX blob d842981068809e9d256474fc67d08ac22d117f5f：1423=34.00、1439=27.70、1525=62.20、6655=138.50、7732=30.45。依營業細則58-3第四項，若無價格調整，候選開盤競價基準等於前日收盤；依12/04揭示買賣價推得候選估值依序34.00、27.70、62.20、138.50、30.35。僅候選，非正式估值；TWT49U日期查詢未取得內容，其他價格調整及收盤申報語義尚待獨立驗證。不得寫 verified=true。
- 12/02 MI_INDEX blob 074d38a178440064e952793e381c8277a210c16e 確認2431收盤7.91；替代估值實際重算待子Run。SMA分類程式尚未修改。其餘21項沿用第16節狀態，未新增PASS；下游 null、3714、risk、PIT 尚待驗收。所有 YouTube 鎖保持不變。

### 第十四批正式重算驗收

- Recovery 47683751867 SUCCESS；子 Run 47684155921 / Job 146191795196：15/15 PASS、重算及 push PASS，品質 gate 因剩餘五檔未估值按設計 FAILED。
- 遠端資料 commit a167385f7a2d98f1b4cb194b07fc00a32d9021b6；blob 2ad261bfa2505076290c3fabaf59f320af351661。2431 close=null、valuationPrice=7.91、SUSPENDED_REFERENCE、sourceDate=20261202；已知市值小計623035449580，增加5465810；未估值6→5檔（1251張），maintenanceRatio=null，PARTIAL。
- 剩餘1423/1439/1525/6655/7732官方競價基準及申報證據未齊；P0-02仍PARTIAL。其餘21項沿用前節，未新增正式資料PASS。未修改YouTube安全鎖。

## 18. 第十五批 SMA 分類與券商正式驗收（20261204）

| ID | 本輪狀態 | 證據／限制 |
|---|---|---|
| P0-01 | UNVERIFIED | 3714 independent official check pending |
| P0-02 | PARTIAL | 5 missing valuations; TWT49U 20261204 missing (404) |
| P0-03 | CARRIED | previous acceptance |
| P0-04 | CARRIED | previous acceptance |
| P0-05 | CARRIED | previous acceptance |
| P0-06 | PASS | 20261204 run 47676613495, 820/820 valid, 6 validNoData, 0 pending, remote 820 CSV no zero-byte files |
| P0-07 | CARRIED | previous acceptance |
| P0-08 | CARRIED | previous acceptance |
| P0-09 | PARTIAL | suspension classification implemented; 9 tests not yet executed; 7 other missing |
| P0-10 | CARRIED | previous acceptance |
| P1-01 | CARRIED | previous acceptance |
| P1-02 | UNVERIFIED | risk source revisions pending |
| P1-03 | CARRIED | previous acceptance |
| P1-04 | CARRIED | previous acceptance |
| P2-01 | UNVERIFIED | PIT evidence incomplete |
| P2-02 | BLOCKED | prediction_allowed=false |
| P2-03 | BLOCKED | prediction_allowed=false |
| P2-04 | BLOCKED | original evidence incomplete |
| P2-05 | UNVERIFIED | not rechecked |
| P2-06 | UNVERIFIED | not rechecked |
| P2-07 | UNVERIFIED | not rechecked |

- SMA classifier 200cdcc, retry integration beb5f62, suspension evidence b8e122b, 9 tests c0ffc8b, workflow 0976c8b. Tests and production retry not yet executed; failedList retained; no fake SMA. 2431 announcement index/corroboration limitation remains.
- TWT49U expected path data_twse_twt49u/20261204_twt49u.json returns 404; corporate action script only covers 0052 prior split. No verified five-price evidence or recalculation yet.
- Broker remote data commit b11f329479a6470e7d987a2ecce0822c1fcd841d (local pre-rebase SHA 7a1d9d62e1 unavailable); job 146167780602 SUCCESS, 820 valid including 6 confirmed no-trade, remote 820 nonzero CSV. P0-06 20261204 PASS.
- Historical 10/21 baseline plus P0-06 yields provisional 11/21; excluding P0-01 pending independent 3714 check yields 10/21 (9 carried + 1 newly verified); no new other PASS. PIT and YouTube locks unchanged.

## 19. 第二十批正式 SMA 回歸與 TWT49U 驗收（20261204）

- TWT49U data commit e6c3af8624b98d2615425804b6cb62f25ef2695e; blob 73a4623a1443145e2b2482cf2d1f6fd58ca1eb56; stat OK, strDate=endDate=20261204, three rows 2345/3701/7780. None of five unresolved valuation codes appears; other corporate actions and official bid/reference evidence remain unverified. P0-02 PARTIAL; no new valuation or ratio.
- Recovery request 30dca6b7b422a0a3f33b6e62ef99a981753c0d65; Recovery 47688318625 SUCCESS; SMA child 47688731976 / 146206124578 SUCCESS, syntax check and 9/9 tests PASS, 0053/2431 SUSPENDED_NO_RETRY, seven attempted and zero recovered. Remote commit 3a9c2c9e992e49a9a77f21b9814c64ddb4a91398; failedList blob acfbdc2b33f80f861cae5e5cee09814886684170 retains all nine. P0-09 PARTIAL; do not repeat identical crawl blindly.
- TWSE ISIN https://isin.twse.com.tw/isin/e_single_main.jsp lists 009834/009835 first listed 2026/12/01; official MI_INDEX https://www.twse.com.tw/exchangeReport/MI_INDEX?date=20261204&response=html&type=ALLBUT0999 shows close 15.30/15.22. Only four trading days by target date, so even SMA5 unavailable. Proposed history-aware classification not yet implemented; five other ETF statuses unresolved.
- P0-01 remains UNVERIFIED: repository CSV blob 2bafd62c0eaa9942d3a930e4a73901f5e6792db0, 3714 9061+784-482-3=9360 lots; independent official MI_MARGN response unavailable.
- P0-02 remains PARTIAL: blob 2ad261bfa2505076290c3fabaf59f320af351661, five missing valuations and maintenanceRatio=null. P0-06 PASS carried; all other statuses from section 18 unchanged. Strict baseline 10/21 (9 carried + 1 previously verified), no new core PASS. P1-02 and P2 remain pending/blocked. No prediction or YouTube changes; all locks retained.

## 20. 第二十一批 SMA 上市適用性及下游 null 修復（20261204）

- 42bf3fa0df6c642ef5ee37319fc0481d338c9726 rejects null/blank/boolean numeric inputs in market environment validator and requires positive OHLC/nonnegative volume for coverage. Formal regression pending; other downstream null conversions, numeric-only universe filter and dynamic universe coverage remain open.
- febf902af7bf7b3b8a560b4f6cbbb159fcc0d3d1 adds evidence-gated NOT_YET_LISTED and INSUFFICIENT_TRADING_HISTORY classification. Conservative calendar-day upper bound under five days only; missing OHLCV remains retryable. 84045fe90ec2584d3b24d5017ed1cc1aac0bed89 adds nine tests (18 total, not yet executed). 0e9bea337bbc330264ce44bfe757fda95c046a71 stores official ISIN listing dates for 009834/009835; 60097ebcf1954674328f909d8585f7c8e4a716a2 integrates retry. No synthetic SMA, no relaxation of validRow, no verified complete row for these two securities. Five remaining ETF listing dates unverified.
- P0-09 PARTIAL, P0-01 UNVERIFIED, P0-02 PARTIAL (five valuations), P1-02 UNVERIFIED, P2-01/05/06/07 UNVERIFIED, P2-02/03/04 BLOCKED. Remaining ten accepted items carried from section 18; strict 10/21 unchanged. No new formal data PASS. No prediction or YouTube workflow changes. Next: official tests and retry after existing dispatcher cooldown, per-period history/price separation, independent valuation and PIT evidence.

## 21. 第二十二批 V2 缺漏數值修復（20261204）

- 9b73a94119549a45347e984e2aab3c028c9f2cc1: V2 version 2.0.1-experimental, optional numeric parser preserves null/blank/boolean as missing, missing RSI no false oversold, missing relative strength bucket, invalid V1 direction score fails closed, missing risk withholds final direction. 73ba957ac7edd7e614f68dace8ddeeb5f6c03125 validates V1 identity/date and completes source validation before replacing V2 output. Output replacement is not fully transactional; filesystem failure handling remains open.
- 762f57670a85ab0f706fbdd131eb9d60e8263841 adds eight regression cases; not yet executed. No V2 generation or prediction publication dispatched. P2-03 remains BLOCKED; no core PASS added. All 21 statuses carried from section 20, strict 10/21. Remaining five ETF listing dates, SMA 18-case formal retry, market environment null tests, valuation, 3714, risk and PIT remain open. All YouTube locks untouched.

## 22. 第二十三至二十四批獨立回歸驗收及 SMA 接續（20261204）

- Read-only data quality workflow 2620f9aa5ef26e68055d9e9c0d4bba4da88ffc12, governance fix c67dda88948c06c72bbace92f3c23c50f9a89e67. First run 47689985284 / job 146209997961: 49/49 PASS, artifact 16004244681. Second run 47690065440 / job 146210249744: 49/49 PASS, artifact 16005270095, SHA256 168210a269e05597b4e731040eb8e75002914eb719c46d576258d15c83ae3f91. Suites: SMA18, environment12, V2 null8, V2 legacy5, contract3, UI3. Node24 audit 47690065379 PASS, registry 47690065372 PASS, public registry 47690065411 PASS. Summary audit 47690065442 FAIL, 81 workflow paths still require normalization; do not bulk-edit production/publication workflows. New regression workflow no longer in changed-path list. No production data or prediction generated by test suite.
- Latest SMA failedList before dispatch blob acfbdc2b33f80f861cae5e5cee09814886684170, nine entries. After cooldown, recovery request d96b51db229cd0630366dcdf8d677fad6df196a6, run 47733518844 IN_PROGRESS. One bounded broker_sma dispatch; inspect child Run and data commit before claiming classifications or retrying. Expected 2 suspended, 2 history insufficient, 5 unresolved; not yet observed.
- Strict core progress remains 10/21, P0 7/10 P1 3/4 P2 0/7. All 21 item statuses carried from section 20. Five remaining ETF listing dates, official valuation evidence, 3714 independent check, V1 blank parser, V2 transactional replacement, risk/PIT remain open. No prediction release or YouTube changes; all locks retained.

## 23. 第二十五批 SMA 正式分類驗收（20261204）

- Recovery 47733518844 / 146348114732 SUCCESS; child 47733984022 / 146349613676 SUCCESS. Node24 18/18 tests PASS, two suspended and two insufficient-history records skipped, remaining five crawled, 0 recovered and 5 failed with missing graph. Data commit 37f2d18423dd90c6d97d4b5edd387555fce31f47; failedList blob dfe8ead3769e4bd370b79f76fb5959271e0d059c, all nine records retained. P0-09 PARTIAL, do not repeat identical crawl without new evidence.
- 00421A/00422A募集20261116–20; 00423A/00425A募集20261118–24; 009830募集20261123–27. Yuanta 20261203 announcement confirms first four fund establishments, not exchange listing dates: https://wealth.yuanta.com.tw/mobile/EC8000/EC800800.aspx?ctl00_ctl00_ContentPlaceHolder1_ContentPlaceHolder1_KMArticleList_KMArticle_RadGrid1ChangePage=2_50 . MoneyDJ reports no trading for first four and blank listing date for 009830: https://www.moneydj.com/etf/x/rank/rank0005.xdjhtm?eord=pe&erank=pe and https://www.moneydj.com/ETF/X/Basic/Basic0004.xdjhtm?etfid=009830.TW . These corroborate possible pre-listing status but do not establish official listing dates; do not set verified=true. No new core PASS; strict 10/21, other statuses unchanged. No prediction or YouTube actions.

## 24. 第二十六批優先順序調整（Owner 2026-12-07）

- 優先保存不可歷史重抓或可能被下一交易日覆蓋的原始資料；正常缺漏先補，特殊ETF、5檔替代估值、3714獨立複核及全域摘要治理延後，不阻塞無依賴的正常流程。例外仍保留原狀態，不造假、不放寬正式品質門檻。
- 20261207 market news blob 10c861d267a2a05641d481df6d79c929d477d4c6, 603 articles generated 2026-12-06T21:33:39.681Z; risk blob e7aa43128c80cc02522aba6057ad7e1be8997340 generated 21:33:48.221Z; both before 09:00 Taipei. Preserve pre-cutoff revisions; actual PIT availability still requires proof. 20261204 external FINAL blob 19bd9dffbbac88f480a47bf7fe0702960a81393c. CNN file index last date 20261204. 20261207 Market Environment path 404; no retroactive live prediction.
- 20261204 gainers list 35 stocks blob 5d5aba1ef88bb9364d61b321a250e2a92684645d; Facts 35 stocks and 6/6 sources marked available blob 5f35d6a3c329a061fdfd9a732acdf1b1ef9116bb; official numeric receipt 404. Existing Facts not yet formally validated. Generic missing-source recovery request fe2d585292208e88af86aa2b019eaa47b9e8bfcb max_dispatches=2, no maintenance_batch. Strict core 10/21 unchanged. No YouTube or prediction publication changes.

## 25. 第二十七至二十八批正常缺漏及 Facts 驗收（20261204）

- Recovery 47737513327 / 146360917696 SUCCESS, official numeric child 47738024173 / 146362543537 SUCCESS. Receipt commit 86757d7d4109b3bd8657cced8456e437819d8cc5, blob 72dcc5829228704a0e31e008c8dee0acf95e5f98; 35 stocks, 802 checks, 0 failures, 10 source SHA256. Facts blob 5f35d6a3c329a061fdfd9a732acdf1b1ef9116bb, 35/35 and 6/6 required sources complete. GitHub compare official run head 0d0a8070ded2fd9fc787bcb3d5d138191162a032 to main: ahead 1, behind 0, only receipt added; no source revision. P2-05 PASS, strict core 11/21 (P0 7/10 P1 3/4 P2 1/7).
- 20261204 legacy analysis blob 664fd77396902f96e3e61a0045224f70f9b7cb6c, 35 stocks; formal analysis-ai and research_pending candidate paths 404. Canonical unified output path is analysis/20261204.json, existing legacy content not accepted as latest contract. Market summary blob 7686f9b476249f3350065e5bc497439e67bb387b preliminary. P2-06/07 remain UNVERIFIED; reuse verified research only, no fake narratives or publication.
- 20261207 pre-open news/risk blobs unchanged from section 24. Market Environment 20261207 and TWT49U 20261207 missing (404). 20261204 futures blob fb2e6105b223703d5b54a77d07f153bce8d64130, T86 e17a6bd247a266777ac8bdf96cd869c5e6c27f08, MI_INDEX a9361a6710397b2f85254ffac547eff54ba0f5fe exist, dates match. No actual new crawler dispatched in batch 28; time-sensitive source scan incomplete. Prioritize TWT49U and latest-only sources, verify publication availability before dispatch. No retroactive live prediction; all PIT and YouTube locks retained. Exceptional ETF and valuation cases deferred by owner.

## 26. 第二十九至三十批｜20261204 時效性原始資料搶救

- Owner clarification: TARGET_DATE remains 20261204; 20261207 intraday is not the repair target. Prioritize missing latest-only sources before next-session overwrite; special ETF, valuation and 3714 exceptions deferred. Do not touch current-session scheduled collection.
- Fubon files index blob 60d32605972e191c94fa5288b31c7b0bc4eff9e6 contains all 36 dated ranking filenames; prior 820/820 broker trade acceptance carried. Pocket latest holdings blob 1d763cf1f3f77e72b5e8e3fcd0c13c5008fc2d8f date 20261202; Wantgoo normalized 20261204 path 404; TDCC latest blob 321706295a605bbfe6382feb15ef0cc1bd0e5c59 observed 20261127, weekly/20261204.json 404. Additional dependencies, not new core denominator items.
- Dispatcher extension ed9561bc5a6c8b530bfa5e42b78c6c034bec1c1e adds bounded time_sensitive_sources and tdcc_weekly lanes, preserves original source date gates. Request a94e506a6c0689ea0341e63816f1d2959eb4e4b0, target 20261204, max_dispatches=2, time_sensitive_sources. Recovery 47744676075 / 146383634122 IN_PROGRESS checkout; no child IDs or data commits yet. Do not change same request while current dispatcher checks out main and reads request; after dispatch completes, submit TDCC lane independently. TDCC latest official observation must not be backdated; verify date exactly 20261204.
- Risk snapshot 20261204 blob f4df606c63fa2d5fab847c9a3fbc13d0d5733462 generated 2026-12-06T17:13:13.208Z, score 60, 94 articles; news blob ad7ad0da4a20f8cb1ff0320fe527dca50b4d8d21 generated 17:13:00.845Z, actual count 94, historical_backfill=true and retrospective_same_publication_date_not_original_capture. External blob 19bd9dffbbac88f480a47bf7fe0702960a81393c FINAL, ten indicators, zero errors; all ten tracked IDs match close/change_percent/market_date. Compare from news/risk commit 64413bffcee397d54b0ac838f4f7e0300cfe9a7f returned 300 file cap across 58 commits; no visible source changes but not full proof. P1-02 remains UNVERIFIED; no pre-cutoff use. Core 11/21 (7/10,3/4,1/7), all other statuses carried. No prediction publication or YouTube actions.

## 27. 第三十一批｜20261204 緊急來源驗收

- Recovery 47744676075 / 146383634122 SUCCESS; only evidenced child 47745164415 Wantgoo / 146385191930 FAILED. Browser 3 attempts, Cloudflare challenge and HTTP403, captured none of financingAmount/financingLots/shortLots, commit skipped. Source actual date unknown, do not infer overwrite. Defer identical retries; no bypass. Pocket dispatch not evidenced, verify active-run/cooldown or summary before further request.
- TDCC weekly request c92242a5b38add65b31c1712ce1fe52a3a2ef33a, exact target 20261204, max_dispatches=1, maintenance_batch=tdcc_weekly. Prior dispatcher completed. Verify actual official observation date and first availability; do not backdate. Run lookup: [{"id":47754117189,"status":"in_progress","conclusion":null}].
- Core 11/21 carried (7/10,3/4,1/7); no new source data acceptance. Preserve 20261204 scope, exceptional cases deferred, no YouTube or prediction actions.

## 28. 第三十二至三十四批｜20261204 TDCC、Wantgoo、Pocket

- TDCC Recovery 47754117189 SUCCESS, child 47754604073 / 146415007890 SUCCESS, 4/4 tests, 70465 rows, 4145 securities, observed_date 2026-12-04, captured_at=available_at=2026-12-07T05:15:55.662Z. Commit e046e7ea97698b69f2968cbadc2ac309a74a6606; latest blob b47ad1293c5877c5eb9a7873ace3cb66f39a7ced, weekly blob eb26e63ab6051642d8bc26d482d74d6b7bdb81eb. Additional source PASS, no core denominator change; no pre-cutoff use.
- Wantgoo displayed HTML retrospective observation commit 4339ecfcf0255ad6dd18a6742e4ec936cc3efc6e, separate include_etf/exclude_etf scopes, 6/8 metrics per scope, missing financing lots and change remain null; no original API response, do not treat as canonical API or official valuation. Exact-date selection and numeric null guard d5d9d0710f7742efa66360b3d823bb1b1f1b45d3, tests 80a22229e5d098e12caf385c4e334588965e8ebf, CI 4fc84a78aa5c224b7b9f695697dab3213abc23ed. Formal CI 47755331830 / 146417264557 SUCCESS, 59/59 tests, 0 fail, artifact 16032131109 digest sha256:8c957c10bca534832deb16c5cc33801b336fac828438321ab4ab8b41697113e8 (reported by GitHub, not independently downloaded). Node24 47755331855, registry 47755331844, public registry 47755331805 SUCCESS; global summary 47755331797 FAILURE deferred. Long-term API JSON, live connectivity and HTML automatic extraction remain unverified/unimplemented; PARTIAL only.
- Pocket isolated lane f26274a3468996ecf9d7b188888aee45ee07920f, request 7faabe461d0a07c188fee277411b5bb6202e61ce, Recovery 47755295870 / 146417152861 IN_PROGRESS checkout, no child ID yet; latest date 20261202 blob 1d763cf1f3f77e72b5e8e3fcd0c13c5008fc2d8f. Do not repeat request while checkout running. Strict 11/21 (7/10,3/4,1/7). Target remains 20261204, no current-day collection changes, PIT and YouTube locks preserved.

## 台積電設備需求 Dashboard｜永久驗收規範（2026-12-09）

- 本項為額外下游 Dashboard 稽核，不改變原 P0/P1/P2 21 項分母。正式輸出 `data_prediction_analysis/tsmc-equipment-demand/dashboard.json`。
- 排程 Registry 必須登記 `build-tsmc-equipment-demand-dashboard.yml`，語意 `market_date`；按稽核目標交易日嚴格驗證，不得僅以檔案存在判定 PASS。歷史稽核若只有更新日期的 mutable snapshot，不得冒充歷史快照。
- 驗證追蹤清單與 builder 的 STOCKS 一致、無缺漏或重複；每檔 trading_date 相同、close 為有限正數，source 及 source_file 不得缺失。保留 TWSE 上市範圍。
- 保留現行高、中、低及零延遲 26 組排程、交易日與資料就緒 gate；無變更不重複部署。Summary 使用 build job 內嵌 v2，正規化不得刪除下游部署 job。
- 驗收證據：20261208 資料 commit 592cf167b356d650331af841b6d247941e3c80c3；正式 build/deploy/artifact Run 48243906039 成功。Registry 修復 c50e86de764f002675e22b5e7057d4bb5777f9c6，Registry Run 48246761665 PASS；Node Run 48246761646 2135/2135 PASS，0 fail、0 skipped。Summary 修復 71e7c281654c89fc1e362bf545b8fdb942a23265，後續全域 Summary CI 尚待驗收。
- 不得因 Dashboard 修復修改 YouTube 上傳鎖、觸發上傳或放寬 PIT 規則；公開 URL 的獨立驗證與後續排程實際執行須另有證據。

- 最終 Summary 驗收：5450de74c438de7f9ce3ed161d50cf614d30a1cc，Run 48251424666 #909 PASS，changed_count=0、unchanged_count=277，工具回歸 12/12；Registry 48251424588 PASS、影片多日期安全 gates 48251424624 5/5 PASS、Node24 48251424627 PASS、Public Page Registry 48251424758 PASS。影片協調 YAML 僅新增 schedule-only summary job，無原始行刪除、無手動上傳 dispatch。無排程工作流不強制新增排程摘要，既有 canonical 摘要不重寫，非標準區塊須人工檢查。最新全量 Node Run 48251121755 與公開網站獨立驗證仍待確認，不以先前 2135/2135 代替新版驗收。

- Node Regression #956 Run 48251121755 / job 148121498733 completed SUCCESS: 2135 tests, 2135 pass, 0 fail, 0 skipped; syntax and tracked-tree cleanliness PASS; log timestamp 2026-12-09T07:27:59Z. Owner supplied dashboard JSON matching 20261208 repository snapshot, generated_at 2026-12-09T06:31:06.393Z, six unique stocks, six valid close prices and source fields. Public URL provenance of pasted payload and actual HTML rendering not independently confirmed; do not mark independent front-end verification PASS without evidence.

- 2026-12-09 owner front-end acceptance: displayed `價格日：20261208｜TWSE 上市`, matching supplied dashboard JSON and repository snapshot. Owner-reported date/scope verification PASS; independent HTTP/browser inspection and per-row rendered values were not performed by assistant. Dashboard repair checklist closed 13/13 for agreed date/scope acceptance; subsequent scheduled refresh remains subject to normal freshness audit. No YouTube dispatch or lock changes.


## SMA v4.1 分級品質驗收（2026-12-15）

- P0-09 SMA 採分級品質門檻，不再要求所有非核心股票完整才可通過 SMA 品質 gate。此規則僅適用 SMA，不改變 21 項分母或其他資料來源的驗收條件。
- 現行暫行 policy `sma-v4.1-turnover-provisional`：當日 TWSE 官方成交金額前50名普通四碼股票加固定代表股 1101、2330、2317、2882，核心有效率100%；前200名加核心，重要股票有效率至少98%；動態 CSV 股票清單整體至少95%。有效列依 validRow（Price/Open/High/Low/Volume/SMA5 數字且 Price>0）；其他均線可用性另列，不宣稱全部均線完整。官方排名必須同日、stat OK，至少900筆且排名列無重複或無效金額；歷史動態清單非已驗證 PIT universe。市值型核心清單尚待正式歷史來源，不得使用今日排名冒充歷史排名。
- 保留真實缺漏及 failedList，後續僅增量補抓，不因小型股缺漏全量重抓，不填造數值。品質 gate PASS 不等同正式下游執行或全部21項 PASS。
- 程式 Commit f0259774f941e0e3fbab34c8930b00a85d6d0a99；Node regression 49265094813 / 151568709979 SUCCESS，五項新 gate 測試均 PASS。Checkpoint artifact v7 修復 831c5f41b6654dbc89e8bd5671de49eb9f5e927d；Node24 49265863838、日期回歸 49265863938、Summary 49265863839、Public registry 49265863828、Scheduled registry 49265863871 均 SUCCESS。
- 固定稽核 SHA b0b74a3a9e2ba572e1a98b13b34f8a2621c79fac：依現行 gate 欄位及同日排名獨立重算，20261209 1375/1389、核心51/51、重要200/200；20261211 1373/1389、核心51/51、重要200/200；20261214 1381/1389、核心52/52、重要200/200，三日覆蓋門檻 PASS。20261210 主檔 API 404，仍缺失。此次未派送補抓、未驗收所有下游、未修改或觸發 YouTube 上傳鎖。融資維持率分級另行驗證，不直接套用 SMA 欄位。


## SMA History v4.1 共用品質與歷史區間驗收（2026-12-15）

- [01] Crawl SMA Data 與 [06] Crawl SMA History 共用 sma_incremental_plan.validRow、stockCodes、twse_important_stocks、sma_quality_gate 及 sma_suspension_policy。品質門檻維持同日成交金額暫行核心100%、重要98%、整體95%；不代表市值排名或 PIT universe 已認證。
- History 必須指定 start_date/end_date，以 TWSE market_chart 已觀測交易日為範圍，支援 start_index/limit 動態股票分批；批次內核心及重要股票優先。每日主檔及個股歷史有效列均可避免重複爬取，僅合併缺漏有效列。不得將個股停牌推論成市場休市，不得填造價格。
- failedList 保留實際嘗試失敗或有證據分類的股票，pending 另由正式主檔及動態清單推導；未嘗試不冒充失敗。停牌/上市證據僅抑制重試，不視為有效列。已有效列移除失敗紀錄；一般失敗可升級為具證據分類。
- 共用 crawl-sma concurrency 防同群組並行，但 pending run 仍可能被取代，尚非可靠 FIFO。Checkpoint 可選 resume_run_id，驗證同 repository/main/History completed run、未過期 Artifact，僅恢復指定日期有效個股歷史列，不覆蓋有效資料。真實 Artifact 恢復及強制取消保存尚未驗收。
- 正式 Node Regression Run 49448983659 / job 152217410259 SUCCESS，11項 History 專屬測試均 PASS。正式 History Run 49452586356 / job 152229478562 SUCCESS；16/16 共用及 History 測試 PASS；start_index=0、limit=20、20261209~20261214，實際6檔爬取、4檔各新增2日歷史資料；合併四日、commit/push、品質 gate 全成功；resume 三步 skipped。
- 固定資料 commit ac8cb4343957f876154ed2515f2837844c322039（2026-12-15 11:12:33 Taipei）。獨立重算：20261209 1379/1389、核心51/51、重要200/200，blob ce63258ba4030fe7185223f0ce1a0e1ee7b9bcf2；20261210 1380/1389、核心52/52、重要200/200，blob 2da32536f190c271faa207be0a967d74c88276e8；20261211 1377/1389、核心51/51、重要200/200，blob b15e6352bb28a26a5c019c49d404515ce8e095f2；20261214 1381/1389、核心52/52、重要200/200，blob d431af7a90dce07fffb18783ce0a57ab4aed3964。四日 gate PASS，合計5517/5556。
- 四日 pending/failedList 筆數依序10/2、9/9、12/2、8/8；差額不得臆測為已嘗試失敗。需追蹤未列入清單之缺漏。分類升級專屬測試、可靠 FIFO、真實 Artifact 恢復及下游正式驗收仍未結案。不改變21項分母、不宣稱全資料完整、不觸發或修改 YouTube 上傳安全鎖。


## 融資維持率分級品質驗收（2026-12-15）

- P0-02 依 Owner 指示採分級驗收：同日官方成交金額排名須驗證，核心缺漏為零、重要覆蓋率至少98%、納入估值股票整體至少95%；正式 COMPLETE 與 ACCEPTABLE_PARTIAL 必須區分。後者只允許 ratioKind=LOWER_BOUND、有限 usableMaintenanceRatio、正分母與保留 missingPrices；不得把 maintenanceRatio=null 轉為零或完整估值。此為專案自訂公式，不是官方全市場維持率。
- 20261214 正式 Run 49427901377 / job 152145050363 SUCCESS，測試、重算、push、品質 gate 均成功；資料 commit 322e804815，main blob 7cb769f483191c06cb46e11b4527ce7017782ef9。926/929=99.6771%，重要100%、coreMissing=[]、rankingVerified=true；6108/6141/7760 共3365張未估值。maintenanceRatio=null、usableMaintenanceRatio=126.8988753516474、ratioKind=LOWER_BOUND、valuationStatus=ACCEPTABLE_PARTIAL。下限只代表已觀測估值，不宣稱缺漏金額已知或完整精確比率。
- 下游須明確保留品質及下限語義；不得用事後資料補造開盤前預測。此項正式品質 gate 通過不等於全部21項或所有下游已驗收。保留全部 YouTube 安全鎖。

## 延遲預測執行與績效隔離（2026-12-15）

- 區分執行時間與資料截止時間：台灣交易日 09:00 為盤前績效分類界線，而非隔離研究生成的硬性停止時間。盤前正式發布仍維持原截止與來源驗證。當日超時的 [03]、[04] 排程可呼叫共用延遲研究 workflow；跨日明確指定日期使用歷史研究入口。保留原 36+30 組 cron 與 prediction-data-main 寫入鎖，不增加排程。
- 延遲研究須固定預測交易日及前一交易日，使用基準日以前的個股行情，不得擷取目標日即時 context。新聞及外部風險使用截止前 Git anchor，核對新聞時間、FINAL 外部指標、擷取時間與日期；市場風險沿用原公式。歷史補抓可做內容稽核，不因 commit 晚於 09:00 直接視為未來行情；新增、修復、修訂、刪除及未來列分別記錄。Git 時間、日期欄位及內容比對不足以獨立證明全模型 PIT；均線基準與歷史 universe 仍須另驗。
- 隔離模式 PREDICTION_DELAYED_RESEARCH=1 共用原演算法，輸出 data_market_environment_delayed_research、data_predictions_delayed_research、data_predictions_v2_delayed_research；research_only=true、pit_verified=false、eligible_for_preopen_performance=false。不可覆寫正式資料、正式 latest pointer、正式策略標籤或盤前績效；不可把研究結果視為正式預測完成或提升 P2 完整性分數。
- 自動重試可重用同預測日、未過期、成功 main Run 的 delayed-prediction-research-v2-YYYYMMDD Artifact，僅允許已知三個來源 workflow，API 查詢失敗不得假設完成。手動研究預設重用，僅 force_generate=true 可強制重新生成；既有永久封存不得覆寫。Artifact 保留14天，永久封存另存 main 的 data_delayed_prediction_archive/YYYYMMDD，包含 research.tar.gz、sha256.txt、run-id.txt；優先驗證永久封存 SHA256 後直接跳過生成及封存，永久封存不存在才檢查暫存 Artifact。網站若增加研究呈現，必須獨立標示實際生成時間、未驗證 PIT 與不列入盤前績效，不得自動替代正式預測。
- 已驗收：20261215 基準20261214；PIT Run 49476953593 / 152310765674，626篇新聞、完整市場風險74.1、prediction_allowed=false；手動 V1/V2 Run 49479548583 / 152319405669 各1047檔、160檔方向調整、Artifact 16850556752；自動 [04] Run 49483200504 / 152333065259 各1047檔，Artifact 16852337714，正式發布與策略 Job skipped。上述證據不包含後續三合一及去重驗收。
- 程式提交：V1 7cab39c7、V2 f61e70f2、[04] 自動分流 026b069b、市場環境研究 183d9e3d、三合一 39f4de3e、[03] 分流 f74bda5b、Artifact 去重 6c1c913c、唯讀權限 fb681580/b686c25f。最新 CI 與生成、重用 Run 需另行驗收。永久資料保存、網站隔離與正式 PIT 仍未結案。所有 YouTube 上傳安全鎖保持不變，禁止上傳。

### 2026-12-15 三合一、永久封存與網站正式驗收

- 三合一研究 Run 49486399907 / job 152342075960 SUCCESS：Market Environment shock_first_day_warning，風險74.1、V1/V2各1047檔、V2方向變更160檔，Artifact 16853612957。永久封存 Run 49488742693 SUCCESS，資料 commit f52d7a39af9fa97413e64094e4ef3b8e087b46ee，research.tar.gz blob 3c009ae14e3d8319fc196ef5a7bc592984045a3e，SHA256 f3408fac6003d046e5a2ec71565453183408a45c8fef85c3e6cb79cb6bd25a0a，source run 49486399907。
- [03] 自動分流與永久封存直接重用正式驗收：49494475797 / 152370768754、49499690618 / 152388680126、49500597891 / 152391840350、49502512036 / 152397911468，四次 SUCCESS，Log 均有 research.tar.gz: OK，生成、驗證新生成資料、Artifact 上傳及 archive job 均 SKIPPED。此為已封存當日去重驗收，不代表翌日自動生成已驗收。
- 網頁 public/delayed-prediction-dashboard.html 獨立研究入口，封存路徑修正 d10e4233、實際封存解析測試 c03737a3、部署 gate f4af3bf0、獨立 CI 86389a9c；CI 49502981538 / 152397894063 SUCCESS，V1/V2各1047、risk74.1。Pages concurrency 06dd2b22 改為 cancel-in-progress:false，保留同一群組，pending 仍可能合併而非嚴格 FIFO；49502159398、49506067965 依序 SUCCESS。正式 Pages job 152415080202 在 17:37:06 Taipei 通過相同封存驗證並發布。
- Owner 實際瀏覽器回報：預測日2026-12-15、基準日2026-12-14、生成15:19:37 Taipei、首日衝擊警告、風險74.1、顯示1047/1047。網站修復驗收10/10；獨立 CI 模擬兩版本，Owner 回報未辨識版本，不宣稱獨立真實瀏覽器驗證兩版本。預設日期改為 Taipei 今日（a6016476），明確 URL date 優先，未有當日封存時顯示不可用而不冒充今日；新版 CI 待確認。
- 研究結果仍 research_only=true、pit_verified=false、eligible_for_preopen_performance=false。完整模型 PIT、翌日自動新日期生成、歷史封存最新日期索引及長期 Pages 容量治理仍未結案；不提升正式 P2 分數，禁止 YouTube 上傳、保留安全鎖。


### P0-08 來源切換（2026-12-31，Owner 批准）

- 從交易日 20261230 啟用 `scripts/build_twse_ranking.js`，既有 36 項驗收分母不變。外資 16 項及量增、量縮、值增、值縮共 20 項由 TWSE T86 / MI_INDEX 原始股數、金額自行計算；保留既有 CSV 檔名及表頭，股票代號與名稱之間明確留白。
- 外資：外陸資買賣超（不含外資自營商），按實際 1/2/3/4/5/10/20/30 個交易日原始股數相加；原始值排序後正負對稱四捨五入至張。量值分別取當日與前交易日原始數字，先相減再量四捨五入至張、值截尾至千元。T86 無個別代號紀錄視為該日該代號無法人交易，不得將整日缺報視為零。上市證券母體由同日 MI_INDEX 決定。
- 檢驗 20261214、18、22、24、29 的 100 張排行、5,000 筆原始排名/量值全相符；歷史官方 T86 20261203（2615）及 MI_INDEX 20261211、20261214 曾有早期與晚期差異，故不再以舊 repo 檔案當作正式晚版。
- 來源發布時間據 [證交所每日收盤行情](https://eshop.twse.com.tw/zh/product/detail/cfec9a1470e448ec91bfde006db361e8) 約 14:00、15:30、17:30；[三大法人買賣超檔](https://eshop.twse.com.tw/zh/product/detail/c4c87ac184e44896a05fcab5a9d544ec) 18:00 不含鉅額、20:00 含鉅額。18:00 後可產出 preliminary，20:00 後重新請求當日 T86、MI_INDEX、前日 MI_INDEX 以及最近三日 T86；若首輪已在晚間，直接驗收晚版。這是晚間實際取得的版本，不保證來源永不再修訂。現行延遲補償排程保留；後續如官方更正，可用明確交易日手動重驗。
- 輸入以原始回應 SHA256、正規化行、實際取得時間、來源 URL 記錄於 `data_fubon/.twse-ranking-inputs/` 不覆寫的內容雜湊檔。收據 `data_fubon/.twse-ranking-receipts/YYYYMMDD.json` 列出 32 個同日/歷史來源與 20 CSV SHA、產出 Run；監控中心重算並核驗每一個雜湊。不得因 Action 成功或早版 CSV 存在直接判定正式資料已完成。
- 主力 16 項待獨立完整分點來源（每天買超前15及賣超前15分點，再逐交易日加總）。不得以不完整樣本、當期重新排行、外資資料或零填代替。P0-08 晚版 20/36 為 PARTIAL；歷史上 20261229 前維持原有驗收規則。原 Fubon 36 項完成收據不得偽造。
- 既有 YouTube 上傳安全鎖、其他資料源及預測模型均不變。

### P0-08 方案 A：MoneyDJ 36 項（2026-12-31，Owner 批准）

- Owner 已確認授權涵蓋 MoneyDJ 36 項自動擷取與儲存。既有 `crawl-rankings.yml` 改用 MoneyDJ，保留原 11 個延遲補償／正常排程、手動 date 與非取消的 concurrency。程式或 workflow 變更另觸發真實驗證；資料 Commit 不觸發此 workflow。無額外 Pages 或 YouTube 操作。
- 官方 Playwright 1.57.0 noble / ubuntu-24.04 / Node 24。主力買賣超各8、外資買賣超各8、量值增縮4；只選上市、1/2/3/4/5/10/20/30日。來源為使用者提供主力頁和網站導航中 D、DA、B、BA、C、CA 頁，不附追蹤參數。Playwright 使用原生下拉選單並等待導航後核對選項、欄位、排行日期及 50 筆；36頁共1,800筆（非不重複證券數）。遇 HTTP 非200、日期混合、缺列、重複股票、方向／排序／數字異常即停止，不覆寫。
- 實測主力買／賣超 12/30、外資買超 12/30、量增與值縮 12/31；來源更新時間不同，禁止將兩天合成當日資料。日期只有月日，以台灣時間與交易日曆最近兩個交易日唯一對應年份，指定交易日必須相符，保護 20261229 以前歷史。不能以最新頁補造歷史日期。
- 先完整驗證36頁再寫入 `data_fubon/fubon_YYYYMMDD_*.csv`；維持舊表頭與檔名。來源收據 `.moneydj-ranking-receipts/YYYYMMDD.json` 保存每頁選項、URL、觀察時刻、原始表格、正規化CSV SHA及整組內容SHA。相同內容及階段不重寫，晚版必須實際於20:00後完整觀察，禁止只因時間經過升級。若舊收據損毀保留並報錯。Git pull 最新 main 後重新比對候選、最多4次非強制推送。舊 TWSE 歷史證據保留，未取得 MoneyDJ 收據前不得宣稱36/36；監控與排程輸出稽核以新收據核驗所有CSV。
- 保留 `build_twse_ranking.js` 獨立官方 20 項計算及既存原始來源。若已有官方收據，從原始來源重新計算並比對排行代碼及淨值（不因差異偽造資料或改寫 MoneyDJ）。可用 `node scripts/crawl_moneydj_rankings.js --compare-twse YYYYMMDD` 唯讀比較；缺官方證據明列 NOT_AVAILABLE，不宣稱當日已交叉驗證。官方舊收據的 canonical CSV 可能已被 MoneyDJ 替換，應使用獨立來源重算或 Git 歷史，不把新 CSV 當作原 TWSE 證據。
