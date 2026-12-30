# TWSE 公司行動事件清冊

上市（TWSE）官方來源，從 2026-12-31 開始每日蒐集。它不是價格資料，不會直接調整目前 SMA 或回測買賣規則。2025 年 10 月至 2026 年 12 月的歷史研究清冊是來源證據的補齊，不是過去各日的盤前快照。

## 檔案與日期

- `data_twse_corporate_actions/registry.json`：中央事件索引。以事件種類、證券代號、**來源明示事件日**識別事件，保存預告、官方參考價結果、明細與修訂；官方公布恢復買賣參考價不等於當日實際市場成交價。
- `data_twse_corporate_actions/bootstrap/20261230/manifest.json`：一次性歷史評估匯入；2252 事件（含權證暫停交易），80 來源收據；69 原始 JSON 回應及 SHA-256，11 筆獨立核對官方公開資料的連結證據。原現行股票宇宙 1759 事件僅為 2026-12-30 當下的範圍，非歷史上市資格。ETF 明細空占位原文保存，但不得用作比率；實際比率由明示預告或公告佐證。歷史補抓不是原始可取得時間。
- `data_twse_corporate_actions/observations/YYYYMMDD/<capture_id>/manifest.json` 與同目錄原始回應：每次實際蒐集的、不可覆寫的證據（日為台北實際執行日，不是排程名義日），包括來源網址、實際觀察時間、HTTP 結果、資料期間、有效筆數、SHA-256、Action run id、attempt id。失敗的回應及已驗證其他來源也會保留；不得以跨午夜、空未驗證網頁或占位值冒充當日資料。
- `data_twse_corporate_actions/daily/YYYYMMDD.json`：每日實際收據，保留所有實際蒐集版本；`latest` 是最近一次結果、`latest_verified` 是當日最近完整來源結果（後續失敗不刪舊證據）。Git blob/commit 可追查對應成功 Action。完整來源意指十種官方表，非所有個別明細都已提供；`detail_pending_count` 另列缺明細數。

原始公告時間 `announcement_at` 只接受來源明示的時間戳，未知就是 null，不能以除權息日、恢復交易日、公告文件日期、抓取時間補寫。原官方預告/結果若只有事件日，仍保存原始日期、`observed_at`、`source_url`、`evidence_path`、`evidence_sha256`。歷史公告的人工來源查核明記 retrospective_manual_verification，沒有原始檔的不能當作自動價量調整的證明。日期量測保留原值，非交易日不自動移動。

## 官方來源

|類型|預告|參考價結果/明細|
|---|---|---|
|除權除息|TWT48U|TWT49U（現有逐交易日 TWT49U 爬蟲照舊；本清冊重讀近期範圍以保存修訂）|
|ETF 分割/反分割|TWTC9U|TWTCAU（明細占位值不得當成有效數字）|
|減資|TWTAVU|TWTAUU、TWTAVUDetail|
|變更面額|TWTB7U|TWTB8U|
|暫停交易|TWTAWU（31 日範圍，上市）|原始暫停及恢復時間；不可當成整日停牌|
|財務原因停止買賣|STOP|官方當日表；未明示恢復日留空|

每日台北 08:11、17:11、22:11（UTC 00:11、09:11、14:11）自然排程，包含休市日。GitHub 延遲依實際台北日期入庫。只使用公開 TWSE 正規端點，失敗保留證據不降低驗收標準。採近 45 日至未來 7 日結果及 31 日暫停交易範圍，詳細查詢對新增事件有界，避免每日大量重抓歷史。正式的 TWT49U 日資料與現行抓取流程不改。

## 共用規則

- 每日監控中心 X-11 使用 `scripts/lib/twse_corporate_actions.js` 同一收據驗證器（獨立補充項，不增減既有 P0/P1/P2 21 核心驗收）。每日排程清冊驗收前一台北曆日。
- SMA 重試：只有中央清冊明示、原始文件有雜湊可核且無衝突的整日停牌區間可暫停重試；恢復交易日不含。一般盤中暫停與未知日期不可推算。這不代表缺少 SMA 已有效，也不產生虛構收盤價。
- KD、十策略、RS 成交量歷史回測由同一讀取器輸出 `corporate_action_context`，獨立揭露交易日事件種類、受影響股票日與實際盤前可見的子集合。這不是買賣訊號、不是交易排除或績效重算；原未還原價格、既有排除、費稅、SMA 及策略規則保留。未來評估調整口徑時應把新規則放在獨立回測，不可覆寫歷史基準。
- `eventsAt(registry,code,date,{asOf})` 明確指定可取得截止時間，使用當時實際已觀察證據，不將回填歷史結果倒推成當日先知。不提供 `asOf` 不返回事件。源端修訂須保存每次不同版本。
- 若無完整同日官方證據，收據保持 partial；失敗來源不刪除既有有效事件。不以日期、價格缺失或 ETF 反分割比率猜測。原始報告欄位中的「最新財報」等非事件資料不納入 PIT 事件欄位。

## 自行核對與測試

`python -m unittest discover -s tests -p test_twse_corporate_actions.py`、`node --test tests/twse_corporate_actions.test.js`、`node --test tests/daily_data_monitor.test.js tests/audit_scheduled_workflow_outputs.test.js`。正式 Action 會先執行核心回歸檢查，再抓取十項公表；失敗保留來源收據，Action 按原驗收誠實失敗。

此清冊與 TWSE 未還原均線口徑一致的數值驗證是不同事項。12/29 已完成獨立富邦比對；未完成完整公司行動調整口徑驗證前，不改現行富邦價格欄位或原策略。正式公告原始發布時間如欠缺，後續只可在官方公告身分及事件有效日確切對應後新增，不得單憑相似標題合併。
