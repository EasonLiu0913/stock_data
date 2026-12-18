# 隔離重播驗證

此工具產生研究證據，尚未授權正式發布。

## 使用方式

在具備 Docker 的 Linux 環境準備 JSON 規格，包含 repo、commit（完整 SHA）、files（相對 Git 路徑陣列）、entry（Node 程式路徑）、image（含 sha256 digest 的已下載映像）與 args。執行 `node scripts/isolated_pinned_replay.js spec.json`。重播程式須將輸出寫入容器的 `/out`。

工具從指定 Git commit 讀取一般檔案，建立唯讀快照。容器禁用網路、唯讀根檔案系統，僅提供快照及獨立輸出目錄。執行成功後輸出檔案與快照雜湊。缺少的依賴會由容器內程式自行報錯，仍須核對是否有靜默 fallback。

## 尚待驗收

獨立觀測 09:00 前的 commit 與資料可取得時間，審核完整檔案清單、映像來源及 digest。以真實 V1/V2 和策略流程執行兩次並比對輸出，檢查缺資料時的行為。驗證容器及工作流程本身的可信度。現有工具不簽署授權，也不自動變更 PIT 標記。YouTube 安全鎖保持原狀。
