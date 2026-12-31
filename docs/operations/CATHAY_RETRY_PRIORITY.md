# 國泰股票視角跨日失敗優先順序

在正式爬蟲開始前，依交易日順序讀取較早日期的獨立操作清冊
`data_fubon_broker_details/.retry-priority/YYYYMMDD-RUN-ATTEMPT.json`。
它不是日行情、不是完整性證據，且不保存任何券商買賣數字。

- 未在上一交易日/較早日期成功解決的失敗代號保持低優先。一般標的保持原股票母體順序。
- 一般批次全部完成後，才開始低優先批次；兩類不混在同一個批次。
- 後續交易日實際取得有效分點資料即解除低優先，下一交易日恢復原順序；同一日期成功的證據不受後來重複失敗執行推翻。
- 官方無交易、尚未嘗試、日期不符及未證實資料均不清除既有失敗。
- 歷史回填只讀目標日期以前的收據，避免後來的結果影響舊交易日重播。
- 同一執行每100檔更新操作收據。單日及區間工作結束後，即使主流程失敗亦嘗試將收據獨立存入 main；並附於日誌 Artifact。強制取消或 runner 喪失時不能保證末次收據已上傳。
- 若同日已有驗證成功的國泰資料，後續重試不再用單一失敗股作全站探針。
- 不改原始資料驗收、同一執行內三輪重試、國泰一頁與2～4秒速率、排程或 YouTube 安全鎖。未完成原始分點仍不得發布。
- 此清冊只保留操作代號及執行證據；不等於跨 Run 保存所有原始股票數據的 checkpoint。


2026-12-31: cross-trading-day ordering is separate from same-date retry. The new durable working ref `cathay-checkpoint/YYYYMMDD` preserves the exact-date P0-05 data and frozen universe after each completed batch; the next Action restores that checkpoint and collects only previously failed/unattempted stocks, without changing the normal failed-code priority receipts. Working refs are separate from main, not private; the existing verified complete-only publication gate remains. No raw partial data is supplied to the monitoring dashboard or downstream.
