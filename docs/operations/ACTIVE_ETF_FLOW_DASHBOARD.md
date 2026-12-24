# 主動式 ETF 資金流向追蹤

- 網頁：`public/active-etf-flow.html`。每天盤後收集資料；既有 Pages 部署從歷史快照重建，無獨立 Pages cron。
- MIS 公開資料來源：https://mis.twse.com.tw/stock/data/all_etf.txt 。只收股票主動型（代號五個數字 + A）、k=1、T86 有上市記錄、日期與盤後時間相符的基金。實際覆蓋檔數逐日公布；空字串不是零。
- 單位變動採 MIS c/d，屬揭露當下的申贖單位資訊，可能是前一日申贖、尚待複審；淨申贖**估算**為 d × h（前日結算單位淨值）。折溢價為 e/f−1，規模估算 c×f；不可當成正式結算或實際成交金額。
- T86 採外陸資買賣超股數（不含外資自營商），與快照日期一致。個股限制 TWSE 上市；其餘持股保留但外資留空。
- 第一版 00981A 持股使用已驗證的 `data_pocket` 日檔；只有當相鄰交易日兩份完整快照都在時可算股數差，新增/退出納入。現金 C_NTD 除以 MIS 估算規模，不包含期貨保證金、RP、應收款。其他 ETF 持股以 MIT 授權的 SheenArtem/TWActiveETFCrawler 每日投信揭露整理作為補充（https://github.com/SheenArtem/TWActiveETFCrawler，授權見 ACTIVE_ETF_FLOW_THIRD_PARTY_LICENSE.txt）；只採每檔實際持股日吻合且股數有效的資料，兩日各自驗證；00981A 仍以自家驗證快照優先。2026/12/23 共有 23/27 同日持股，2 檔尚未揭露當日、2 檔來源未涵蓋。現金部位目前 00981A、00405A、00982A、00992A、00415A 有獨立現金科目，其他未知留 null；可新增經驗證的 `data_active_etf_flow/holdings/<代號>_<日期>.json` 同 schema 資料。原始股數差包含公司行動等，不代表實際買賣或因果。
- 每日補充來源當日及前一交易日持股；合併只增加新驗證基金，保留原有資料。原始日檔 `data_active_etf_flow/YYYYMMDD.json` 不覆寫，錯誤日期、低覆蓋、缺關鍵 ETF、法人欄位錯誤即報錯；無法補抓歷史 MIS 時標示缺口。收集 workflow 每交易日最多一次定時執行，可手動重試；不監聽 push。只有新增資料才呼叫既有 Pages，原有 YouTube 安全設定未動。
- 驗證：`node --test tests/active_etf_flow.test.js`；`node scripts/active_etf_flow.js build /tmp/active-etf-flow-data.json`。

直接投信來源：群益 buyback API 以 date2 對齊資料基準日，驗證 NAV/單位≈單位淨值，使用 disUnit（正式單位差）及現金科目；富邦基金資產頁以同日 NAV、單位與現金欄驗證，未公告正式單位差時保留 MIS。PCF 正式申贖金額仍以單位差×當日 NAV 估算。來源失敗不阻擋 MIS 日檔，未知不補零。

網頁最多載入最近 20 個揭露日以維持手機載入速度，所有日期仍在 GitHub 日檔永久累積。

## 2026-12-24 00981A 持股補充（非 Pocket 快照）

- `data_active_etf_flow/holdings/00981A_20261224.json` 為股票專用補充，經 MIT 授權上游報表與統一投信當日基金投資組合逐筆核對，50/50 檔股數和權重一致（逐檔公布權重加總 92.27%，官方資產配置為 92.28%，差異源自四捨五入）。
- 資料來源：[可重現的上游報表](https://github.com/SheenArtem/TWActiveETFCrawler/blob/74c50f788a27b9cb89cb43c04d5d736e23e23061/docs/data_2026-12-24.json)、[統一投信官方基金投資組合](https://www.ezmoney.com.tw/ETF/Fund/Info?fundCode=49YTW#asset)。只保存已授權上游的標準化股票數據；未確認官方網站其他科目公開再散布許可前，不轉載原表、現金／期貨數據。
- 持股補充採本 Dashboard 既有讀取順序，不覆寫 `data_pocket`、不製造 Pocket 成功收據、不更動 ACCESS_STOP 或舊版完整快照覆蓋率；產業及非股票科目留缺。正式資金流向日檔需獨立完成，不能因股票補充而宣稱 12/24 全部 ETF 流向已收集成功。
