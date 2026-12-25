# 市場題材情報雷達（跨產業）
  
## 使用
- 網頁：`public/market-theme-radar.html`，從現有首頁連入。
- 每日：`.github/workflows/collect-market-theme-radar.yml`，台灣 06:40（UTC 22:40），包含假日。以實際取得時間為準，排程延遲不回填假時間。
- 手動：`python3 scripts/market_theme_radar.py`，或 workflow_dispatch；`--emit` 僅輸出不寫入。
- 測試：`python3 -m unittest discover -s tests -p test_market_theme_radar.py`。

## 來源與增量
`config/market-theme-sources.json` 是可擴充的來源登錄冊。現有官方政策、公司IR、四個中英文跨產業事件RSS查詢；待驗證來源獨立列出，不能冒稱已抓取。新增來源先驗證合法公開存取、解析、最新日期及重試規範，遇403或429停止，不繞過限制。Congress.gov API需官方金鑰，未設定。Google News是發現管道，不等於新聞已獨立證實；只保存公開標題、發布者、連結與時間，保留來源類型。當相同正規化標題刊登同日則合併；不同日或不同標題仍保留，未做語義事件歸併。單次新聞RSS通常上限100，聯邦公報最多50，明確標記達上限，並非宣稱全網完整。
  
`data_theme_radar/daily/YYYYMMDD.json` 保存新觀測、來源狀態、量價摘要及首次成熟的研究結果。重跑同日合併既有觀測，不改首次取得時間；同一來源同一事件/URL只記一次。公開頁面是最多500筆、首次取得30日內的快覽，完整觀測保留在GitHub。來源候選由新聞發布者聚合供人工驗證，不無限制爬取第三方網站。不同產業皆可入庫，未分類的事件保留在「待研判／其他」，新增標籤與代表股池可直接改registry。依事件標題明確交易所代號與公司IR映射擴充行情觀察，無明確映射不猜測。
  
## 量價與成績
公開 Yahoo Finance chart 日線是非官方且不保證供應的研究來源；SPY最新完整交易日作基準，缺OHLCV或日期不一致不算正常股池，不能拿前一日值填補。以實際收盤後資料算MA5、前20日均量（不含當日）、收紅與當日報酬。初步轉強、起漲確認為待驗證觀察規則，要求同日覆蓋至少70%，若股池不足標明。所有新聞標籤與關聯股池均為研究提示而非真偽核實或直接買賣建議。

首次公開時間（日期只有日精度則另標記）與首次真實取得時間分開；超過48小時（日期精度則超過1日）的事後補讀不記作即時預警成績。只評估有直接代號的非歷史觀測，在該股票與事件首次明確關聯後**下一個完整美股交易日**進場，第3個交易日收盤退出，等待5個完整交易日才成熟；首個單日漲≥5%且站上MA5為暫定命中，無則未命中。資料缺失不算未命中。未扣交易成本，不可等同可實現勝率。候選來源與回溯案例不計歷史領先成績；後續累積反轉/失敗與樣本外驗證必須一併看。每日只提交新的觀測、更新日期或覆蓋變化；不因既有爬蟲完成重複觸發。與台股正式預測、YouTube及上傳安全鎖完全獨立。

## 2026-12-25 新聞 RSS 擴充
- 中央通訊社產經證券、科技兩個公開 RSS 已在 12/25 瀏覽器直接驗證 20 筆、最新日期、標題、原始連結與時區。依 [RSS 使用規範](https://www.cna.com.tw/about/rss.aspx) 僅供個人非商業研究，保存標題、原始連結與日期，來源明示中央通訊社，不抓取或轉載全文／圖片（RSS 前言依次節規則保存）；仍視為新聞待查證。各 feed 20 筆上限，達上限明示可能缺漏；正式排程再驗證 runner 連線。已接入發布者不計入新發現發布者候選。
- GlobeNewswire 官方 [RSS 清冊](https://www.globenewswire.com/rss/list) 合約公告實測可讀 20 筆，含公司代號與發布時間；公開網站長期再發布／存檔授權未確認，先留候選。PR Newswire [RSS 清冊](https://www.prnewswire.com/rss/) 可讀，[使用條款](https://www.prnewswire.com/terms-of-use/) 限制第三方公開再分發及資料庫保存，先留候選。兩者未取得適用授權前不入庫、不將公開閱讀權當作公開轉載權。

## 2026-12-25 內容分級保存
依使用者要求，有明確可使用的全文便保存，不將公開瀏覽等同第三方公開再發布授權。`content_policy`、`content_policy_url`、`content_policy_note` 是每個來源的清冊契約：
- `government_document`：美國聯邦公報依 [GovInfo 公共領域及著作權政策](https://www.govinfo.gov/about/policies)，從 API 的官方 PDF 路徑取得同一政府文書的 HTML 正文；正文需通過 Federal Register 格式檢查，第三方權利標示除外。失敗保留官方摘要，不假稱完整。
- `government_release`：USTR、DOE、FDA、NASA 政府原創新聞公告依各官方政策（清冊連結）保留 RSS 提供的內容；RSS body 不等於完整文章，若官方同網域頁面有結構化 articleBody，或經瀏覽器核對的 DOE/NASA Science 正文容器，則另存全文；排除 NASA 圖片專頁與圖像說明。2026-12-25 實測 GovInfo 文件 2026-26214 的 pre 正文、DOE 公告及 NASA Science 正文容器。拒絕跨來源跳轉、明示版權／第三方使用限制及過大資料。不保存影音、圖片或整頁 HTML。
- `rss_intro`：中央通訊社只保存 RSS 供個人非商業使用的前言，含原始發稿訊頭、標題與原始連結，不抓取全文。
- `metadata_only`：MP Materials、Energy Fuels 明示限制公開再發布；其他公司或新聞來源公開長期存檔權限未確認，只保存標題、發布者及連結。GlobeNewswire、PR Newswire 保持候選。
完整允許內容存於 `data_theme_radar/daily/YYYYMMDD.json` 的新觀測 `content.text`，附來源 URL、政策 URL、實際取得時間、類型與正文取得狀態；公開 dashboard 僅載入400字元預覽及當日資料檔連結，避免整批全文使 Pages 過大。已保存資料維持原樣，未新增的歷史事件不冒充今日首次取得；正文只在新增觀測時嘗試，失敗仍保留事件及狀態。新規則待下一次正式排程驗收。
