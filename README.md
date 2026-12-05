# 月結檢查：ERP 資料最小化 × 可逆假名化 × AI 交接包（POC）

[![測試](https://github.com/yaolemon17/erp-pseudonym-poc/actions/workflows/test.yml/badge.svg)](https://github.com/yaolemon17/erp-pseudonym-poc/actions/workflows/test.yml)

在自己的瀏覽器裡上傳 ERP 訂單匯出檔，馬上看出哪些客戶毛利掉了、帳拖太久、賣低於成本，再產生只含假名代號與彙總指標的 AI 交接包。原始資料與代號對照表只留在瀏覽器裡；交接包由使用者自己複製或下載，才會離開這台電腦。

**線上試用**：https://yaolemon17.github.io/erp-pseudonym-poc/ （免安裝、免登入；頁尾可下載虛構範例檔）

> 本專案所有資料均為虛構：客戶名稱、統一編號、聯絡人、電話、Email、地址全部捏造，與任何真實公司或個人無關。

![載入範例檔後的畫面：本月重點、四個關鍵數字與跳轉列](docs/assets/screenshot.png)

## 功能

1. 上傳 ERP 訂單明細 CSV（UTF-8 或 Big5 自動辨識）
2. 在瀏覽器內算出：毛利異常客戶（分級）、各客戶逐月毛利率與變化、逾期帳款、低於成本訂單，以及需要回 ERP 修正的資料清單；附兩張圖（毛利變化、未收帳款組成），可直接列印
3. 產生 **AI 交接包**：同一統編對應同一個假名代號（如 `客戶K7Q-07`），只含彙總指標與提示文字；畫面、複製、下載三者為同一字串
4. 把 AI 的回覆貼回來，代號自動換回真名；查無或非本批次的代號會標黃；貼回內容一律當純文字顯示

## 運作原理：資料怎麼保護

- **沒有後端**：純前端靜態網頁，沒有伺服器、沒有 AI 呼叫、沒有 API 金鑰、沒有外部套件或 CDN
- **禁止對外連線**：`index.html` 的 Content-Security-Policy 設定 `connect-src 'none'`，並禁止載入任何外部資源
- **只存在記憶體**：資料與代號對照表不寫入瀏覽器儲存區；關掉分頁就消失，兩個分頁互不相通
- **交接包雙重把關**：只用允許的彙總欄位與代號組裝；輸出前再逐格檢查格式，任何一格不符就停止產生

每一欄資料的處理方式（保留／假名化／泛化／彙總／刪除）與理由，見[範圍與驗收答案](docs/設計/範圍與驗收答案.md)第 6 節。

## 已知限制

- **假名化不等於匿名**：代號本身不洩密，但「營收規模＋產業＋地區」的組合，仍可能讓熟悉業界的人猜出是哪一家
- **管得住系統，管不住人**：工具保證自己不外送，但使用者仍可能把其他畫面截圖貼給 AI；正式導入時需搭配使用規範
- **AI 可能捏造代號**：貼回時查無的代號會標示出來，但無法判斷 AI 內容本身是否正確
- **瀏覽器**：只在 Chromium 系列瀏覽器（Chrome、Edge）測試過，Firefox、Safari 尚未驗證
- **刻意不做的功能**：Excel 匯入、在網頁上修正資料、依名稱判斷同一家客戶等，取捨理由見[範圍與驗收答案](docs/設計/範圍與驗收答案.md)第 4 節

## 本機執行

不需要安裝或建置。下載或 clone 後擇一：

```bash
# 方式一：用任何靜態伺服器
python -m http.server 8000
# 瀏覽器開啟 http://localhost:8000
```

方式二：直接用瀏覽器開啟 `index.html`（已在 Chromium 系列瀏覽器確認可用）。

範例檔：`data/虛構_ERP訂單明細_2026-08至10.csv`（另有 Big5 版本）。

## 調整規則

分級門檻、結帳基準日的預設規則、交接包金額精度，都集中在 `js/config.js` 最上面的設定區。

## 驗證

需要 Node.js 18 以上與 Python 3.10 以上（`python` 指令須可直接在命令列執行），不需安裝任何套件。

```bash
npm test
```

會依序執行：

| 測試 | 內容 |
|---|---|
| `tests/check_against_answers.js` | 用網頁同一份 JavaScript 對照標準答案，另含邊界與反例測試（UTF-8、Big5 兩檔） |
| `tests/cross_check.js` | 與另一種語言寫的獨立驗算（`tools/verify_answers.py`）逐客戶、逐月交叉比對 |
| `tests/blind_check.js` | 盲測：看不到程式碼的第三方出的兩份新資料，逐格比對手算答案（見[盲測報告](docs/驗證/盲測報告.md)） |

推送到 master 或建立 Pull Request 時，GitHub Actions 會自動執行。標準答案見[範圍與驗收答案](docs/設計/範圍與驗收答案.md)第 5 節。

重新產生範例資料（固定亂數種子，每次結果相同；會覆寫 `data/` 內的檔案）：

```bash
node tools/gen_fake_data.js
```

## 專案結構

| 路徑 | 內容 |
|---|---|
| `index.html`、`css/`、`js/` | 網頁本體（`config` 設定、`parse` 解析、`calc` 計算、`handoff` 假名化與交接包、`charts` 圖表、`ui` 畫面） |
| `data/` | 虛構範例資料與欄位說明 |
| `tests/` | 測試；`tests/blind/` 為盲測資料與標準答案 |
| `tools/` | 範例資料產生器、Big5 副本產生、Python 獨立驗算 |
| `docs/` | 設計、驗證與開發紀錄，見[文件導覽](docs/README.md) |

## 授權

[MIT](LICENSE)
