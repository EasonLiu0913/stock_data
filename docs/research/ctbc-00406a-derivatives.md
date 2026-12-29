# 00406A 衍生品與市場影響研究（資料接入驗證）

目的：保存每日收盤後的官方基金衍生品曝險，再以既有市場資料研究波動、報酬及到期日效應。此為獨立研究資料，並不改變正式交易策略。

## 官方來源及驗收

- POST https://www.ctbcinvestments.com.tw/API/home/AuthToken?token=www.ctbcinvestments.com ; JSON body `{"token":"www.ctbcinvestments.com"}`。
- POST https://www.ctbcinvestments.com.tw/API/etf/ETFHoldingWeight ; query token 與 JSON body 同一即時 token，FID E0038，StartDate 為目標日 ISO 日期。不得記錄 token、請求完整 URL、或錯誤原始回應。
- 僅接受 ETF_ID 00406A、CNO 00682450、FID E0038、指定資料日期及 NAV_DT 同日；核對 NAV、單位及資產、期貨乘數與名目、報表權重，缺資料不作零。選擇權提供系列及月份，未揭露履約價、執行權利金；price_=0、amount_=1 不作價格與金額。
- 保存正規化必要事實、日期、來源、實際取得時間，不保存原始全基金資料、token、憑證。資料位置 `data_active_etf_flow/derivatives/00406A/YYYYMMDD.json`。已有有效檔則 no-op。
- 開發樣本由使用者 2026/12/29 提供；來源網站雲端首測 AuthToken HTTP 503，使用者的 Mac Chrome 原完整請求（含 JSON body）測得 ResultCode 0；GitHub 首次漏 body 回 503。修正 body 後仍需正式來源連線驗收，不複製使用者瀏覽器 cookie、token 或其他安全憑證。測試 fixture 為合成資料；首次 GitHub 主分支連線驗收成功（修正 AuthToken JSON body）：[Action 52501019093](https://github.com/EasonLiu0913/stock_data/actions/runs/52501019093/job/162422688351)，12/29 正規化 27,400 口賣出買權及 6,360 口臺指期多單，與使用者提供樣本一致，無瀏覽器 cookie。工作日 13:31、19:05、22:35（台北）每日自然執行；13:31 為使用者指定試驗時段，維持同日資料驗收，後續兩輪只補缺、同日有效檔 no-op，假日跳過。觀察五個完整交易日，記錄各輪原定／實際時間、延遲、實際首次正式成功及未發布或來源錯誤，再由使用者決定是否調整。
- 研究重用既有 MI_INDEX、ETF 資金流、台指期法人；另核對期交所 TXO Call OI 與 Taiwan VIX（非美國 VIX）。Call OI 集中度不是當日交易量；股價方向受多因素影響。按公布時點區分同日描述和前一日已知部位預測未來報酬；先累積至少 20／60 個合格交易日再做比較。保留來源缺口，不聲稱因果。
