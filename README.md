# 教學紀錄系統

這是一個供**單一教師帳號管理**、家長與學生以唯讀方式查閱自己紀錄的教學紀錄工具，部署於 GitHub Pages（https://yzhsage.github.io/TeachingRecord2/），資料保存於 Firebase Realtime Database。系統包含今日工作台、班級與學生管理、學生總覽、課表、點名、上課影片連結、成績、段考專區、收費、備份、家長／學生入口，以及整合國定假日、校內活動與大考日期的行事曆。

完整的功能清單、日常操作、資料結構、備份、安全、測試、發布與未來工作，請參閱 [功能清單與未來維護指南](docs/TEACHING_RECORD_MAINTENANCE.md)。

## 目前功能

| 區域 | 功能說明 |
|---|---|
| 今日工作台 | 開啟系統的預設頁：今日課程與點名進度、待處理清單（過去 7 天未點名、近兩個月缺課影片未填、學費逾期、備份過期）、未來 21 天的段考與大考倒數，點任一項直接跳到處理畫面 |
| 班級 | 新增、編輯與封存班級，管理學生、學校、年級、分組、課表規則與單次補課；可逐位還原或永久清除已刪名單但仍殘留紀錄的學生；學生目前班級的分組會優先於全域或其他班級資料，且可直接改回數A、數B或未分組；所有主要頁面使用一致的桌機／平板內容寬度 |
| 點名 | 依上課日期記錄出席、請假、曠課、遲到、早退、延課與假期；出席可同時加選遲到／早退，並保留備註；學生學校欄有分組時會顯示為「學校．數A／數B」；總覽提供儀表板、學生行為分析、完整上課情形矩陣與真正異常時間軸。停班日當天起即不再列入應出席；異常只標示停班日／停班後、入班前、全班延課日仍有個人狀態、未知或名單外紀錄。點異常項目或矩陣儲存格會在總覽內開啟固定於畫面下方的編輯窗格；停班日異常可直接清除，不必另填出缺勤狀態；誤按停班可在學生管理中撤銷停班，保留原學生 ID 與歷史資料 |
| 成績 | 管理平時考與段考欄位；提供平均、中位數、最高／最低、及格率、填寫率、分數分布、各次評量摘要、個別排行、班均差與趨勢圖；平時考可修改名稱與範圍，成績可依數A／數B／未分組篩選；段考另支援班排／校排 |
| 學生總覽 | 跨班搜尋學生，查看出席率、平均成績、最近上課與家長帳戶綁定狀態；點進學生卡可看各班成績、出缺勤與上課影片，並建立或停用家長／學生 8 碼認證碼 |
| 家長／學生入口 | 以 Google 帳戶或電子郵件註冊登入後，輸入老師給的 8 碼認證碼綁定學生；只能讀取自己綁定學生的發布副本（成績、出缺勤、上課影片），看不到其他學生資料與老師的私人備註；小班級會隱藏班平均，避免反推他人分數 |
| 上課影片 | 彙整請假、曠課紀錄，逐日填入錄影連結，家長／學生端可直接開啟觀看 |
| 段考專區 | 依段考別彙整各校考程日期、倒數天數與年級／科目範圍，缺漏一目了然，範圍可直接編輯，並可一鍵複製整理文字貼到 LINE 或筆記；另附大考倒數。點名頁的段考範圍面板與專區共用同一份資料 |
| 收費 | 記錄收費區間、金額、教材費、折扣、已收狀態與收款日期，可篩選逾期未收 |
| 行事曆 | 顯示國定假日、學測／分科測驗／會考與自訂事件；自訂事件支援不連續日期、連續日期區間、適用學校複選、編輯與刪除 |
| 備份 | 匯出與匯入 JSON（schemaVersion 2）；備份包含班級索引、學生主檔索引、各班出缺勤／成績／收費、手動行事曆事件與段考範圍；超過 7 天未備份會提醒；永久清除學生資料前應先備份 |

上方導覽的「行事曆」會開啟月曆。國定假日以不同底色標示；選定日期沒有節日或事件時，下方事件窗格會隱藏。事件清單會顯示事件名稱、適用學校與多日數量。

若刪除學生後在「學生與課表」上方看到「找到幾位『消失的學生』紀錄」，代表出缺勤、成績或收費資料仍保留該學生 ID。確認不需要這些資料時，可逐位按「永久清除全部紀錄」，先查看出缺勤、平時考、段考與收費筆數，再經二次確認清除；這會同步移除本班各資料中的該學生 ID 與 studentIndex 的本班索引，不會影響其他學生或其他班級。若想保留歷史資料，則應輸入姓名按「還原」，不要使用永久清除。

在班級的「平時考」與「段考」頁面，成績輸入欄會依 90–100、80–89、70–79、60–69、未達 60 顯示色階；畫面同時提供班級 KPI、分布條、各次評量摘要、個別表現排行，以及含最新、變化、班均差、最高、最低與 PR 的學生統計表。各次評量的人數分母會依考試日期判定當時已入班且尚未停班的學生，因此後來入班或之後停班的學生不會被算入早期考試；摘要會顯示「已填／當時人數」，填寫率、各次平均與趨勢也採同一規則。若舊評量沒有日期，則以現有名單維持相容計算。欄位標題右上角的鉛筆按鈕可修改平時考或段考名稱；平時考編輯器會一併提供範圍欄位。按「儲存」或 Enter 套用，按 Escape／「取消」放棄；修改名稱或範圍不會影響該欄既有分數、日期、科目或班排／校排。成績頁的分組選單可切換全部分組、數A、數B或未分組／不適用，會同步更新統計、排行、趨勢與矩陣。學生在目前班級若明確選擇「未分組／不適用」，系統會以目前班級的空白設定為準，不會帶入 studentIndex 或其他班級的數A／數B。色階以 100 分量尺提供直覺提示，非百分制評量請依實際滿分自行換算後解讀。

## 學生為本資料模型

目前正式資料已採學生為本的頂層節點（見下方「資料保存位置」），畫面層仍以班級為單位操作，由 `src/studentFirstStorage.js` 在兩種形狀之間轉換：讀取時組回各班的點名、成績與收費，寫入時只更新有變動的列，避免兩個分頁或兩台裝置同時儲存時互相覆蓋。舊版 `records/` 節點只保留在安全規則中作相容，不再是正式資料來源。

`scripts/` 另保留遷移與核對工具（例如 `migration-preview.mjs` 只讀本機 JSON 備份、輸出同名候選與歷史學生清單，不連線寫入 Firebase）：

```bash
node scripts/migration-preview.mjs /path/to/教學紀錄備份.json ./migration-preview
```

資料結構、同名人工確認原則與遷移紀錄請參考 [`docs/MIGRATION_PHASE1.md`](docs/MIGRATION_PHASE1.md)、[`docs/DATA_MODEL_TUTORING_CENTER.md`](docs/DATA_MODEL_TUTORING_CENTER.md) 與 [`docs/DATA_MODEL_ID_RULES.md`](docs/DATA_MODEL_ID_RULES.md)。

## 專案結構

| 路徑 | 用途 |
|---|---|
| `src/App.jsx` | 主要畫面、班級流程、行事曆、出缺勤、成績與資料操作 |
| `src/AuthGate.jsx` | 登入閘門：教師以管理者密碼或 Google 帳戶登入，家長／學生以 Google 或電子郵件註冊登入後進入唯讀入口 |
| `src/StudentOverview.jsx` | 學生總覽、學生卡入口與家長／學生認證碼管理 |
| `src/StudentCard.jsx` | 單一學生的成績、出缺勤與上課影片卡片，教師端與家長端共用 |
| `src/ParentPortal.jsx` | 家長／學生唯讀入口與認證碼綁定 |
| `src/portalPublish.js` | 教師儲存後自動重建並發布各學生的家長查閱副本，只寫有變動的學生 |
| `src/ExamRangePanel.jsx` | 依學期、學校、科目編輯段考範圍 |
| `src/Dashboard.jsx`、`src/ExamZone.jsx` | 今日工作台與段考專區畫面 |
| `src/workbench.js` | 工作台與段考專區的彙整邏輯（點名進度、待處理、逾期、倒數、範圍缺漏） |
| `src/schedule.js` | 共用課表判斷：哪班哪天上課、單次調整、隔週規則 |
| `src/studentFirstStorage.js` | 學生為本頂層節點與班級畫面資料之間的讀寫轉換，只更新有變動的列 |
| `src/studentRecords.js` | 學生卡與家長副本的組裝、隱私規則（小班級隱藏班平均、私人備註不發布） |
| `src/firebaseRead.js` | 可靠讀取：等登入就緒、逾時與重試，讀取失敗會拋錯而不是假裝資料是空的 |
| `src/firebase.js` | Firebase 初始化設定 |
| `src/calendar.js` | 行事曆事件正規化、日期判斷與連續性判斷 |
| `src/attendance.js` | 出缺勤複選狀態正規化、舊資料相容與總覽統計 |
| `src/students.js` | 學生主檔相容建立、班別日期區間、班別專屬學校與分組 fallback |
| `src/assessment.js` | 成績數值解析、100 分色帶、分數分布、中位數與前後次變化 |
| `public/calendar/national-holidays.json` | 由政府辦公日曆資料產生的國定假日資料 |
| `public/calendar/major-exams.json` | 經官方公告確認的大考日期資料 |
| `scripts/sync-holidays.mjs` | 下載並轉換官方國定假日資料 |
| `scripts/calendar.test.mjs` | 行事曆日期、事件與多選學校資料測試 |
| `scripts/attendance.test.mjs` | 出缺勤舊字串、複選互斥規則、停班邊界與總覽統計測試 |
| `scripts/students.test.mjs` | 學生主檔合併、停班／復課日期、班別學校與數A／數B分組優先順序測試 |
| `scripts/assessment.test.mjs` | 成績色帶、分布比例、中位數與變化量測試 |
| `scripts/*.test.mjs` | 其餘測試涵蓋學生紀錄與家長副本隱私、認證碼綁定、段考範圍、影片連結、日期格式與錯誤訊息等（`npm test` 一次跑全部） |
| `.github/workflows/deploy.yml` | GitHub Pages 建置與發布 |
| `.github/workflows/sync-holidays.yml` | 定期同步官方國定假日資料 |
| `firebase.rules.json` | Firebase Realtime Database 安全規則：教師帳號可讀寫全部，家長／學生只能讀自己綁定學生的發布副本 |

## Firebase 登入與安全規則

登入分兩種身分。教師身分由 `src/teacherIdentity.js` 的固定 Firebase UID（`TEACHER_UID`）認定，`AuthGate.jsx` 與 `ParentPortal.jsx` 共用同一判斷；教師可用管理者密碼或同一個 Google 帳戶登入（管理者密碼登入的帳號電子郵件只用於登入，不用於身分判斷）。家長／學生以 Google 帳戶或電子郵件註冊登入，首次登入輸入老師在學生總覽建立的 8 碼認證碼綁定學生，之後只能讀取自己綁定學生的發布副本。密碼只在登入畫面輸入，**不要寫入程式碼或提交至 Git**。

`firebase.rules.json` 以教師固定 UID 限制正式資料節點的讀寫；小墨專用帳號 UID 只允許讀寫 `examRanges` 與 `calendarEvents`，其他節點不給。家長／學生僅能讀取 `portalStudentData/<自己綁定的學生 id>`，認證碼節點只允許在未被使用、未停用時被綁定帳戶認領，其他路徑預設拒絕。若日後更換教師帳號，必須同步修改 `src/teacherIdentity.js` 與 `firebase.rules.json`，再到 Firebase Console 的 Realtime Database → Rules 發布新規則。

## 資料保存位置

正式資料位於 Firebase Realtime Database 的頂層節點（學生為本模型）：

| 路徑 | 內容 |
|---|---|
| `students/<學生 id>` | 學生主檔：姓名、別名與各班 enrollment（班級、學校、年級、分組、進班／停課／復課日期） |
| `classes/<班級 id>` | 班級設定：名稱、科目、年級、是否收費、課表規則、單次補課與封存狀態 |
| `attendance/<紀錄 id>` | 逐筆出缺勤紀錄（學生、班級、日期、狀態） |
| `attendanceJournal/<紀錄 id>` | 每班每日的上課內容、備註與錄影連結 |
| `assessments/<紀錄 id>`、`assessmentColumns/<欄位 id>` | 平時考與段考的分數列與評量欄位（名稱、日期、科目、範圍、班排／校排） |
| `fees/<紀錄 id>` | 收費紀錄（學生、班級、區間、金額、付款狀態） |
| `calendarEvents` | 手動建立的行事曆事件 |
| `examRanges/<範圍 id>` | 依學期、學校、科目記錄的段考範圍 |
| `meta/lastBackupAt` | 最近一次成功同步的備份時間 |
| `portalInvites/<認證碼>` | 家長／學生 8 碼認證碼與綁定狀態 |
| `portalAccounts/<uid>` | 家長／學生帳戶與其綁定的學生清單 |
| `portalStudentData/<學生 id>` | 發布給家長／學生查閱的唯讀副本，由教師端儲存後自動更新 |

畫面層使用的 `classIndex`、`studentIndex` 與各班 `attendance:`／`quiz:`／`exam:`／`fee:` 是 `src/studentFirstStorage.js` 即時組裝的形狀，不是 Firebase 裡的實際節點；JSON 備份則沿用這組形狀（schemaVersion 2），方便跨版本還原。舊版 `records/` 與 `compatibility/` 節點僅保留在安全規則中作相容，正式程式不再讀寫。

官方國定假日與大考資料是隨網站發布的靜態檔案，不會寫入 Firebase。手動行事曆事件與段考範圍會包含在 JSON 備份中；家長帳戶與認證碼不在備份範圍內，還原備份不會異動家長綁定。

## 行事曆資料維護

國定假日資料由政府行政機關辦公日曆資料轉換而來。可以在專案根目錄執行下列指令重新產生資料：

```bash
npm run sync:holidays
```

GitHub Actions 會每月執行同步；只有資料實際變更時才會提交，之後由部署流程發布新資料。同步腳本產生的 `public/calendar/national-holidays.json` 不應手動修改。

學測、分科測驗與國中教育會考不是固定規則，而是依年度官方簡章或公告確認。因此，年度資料請人工核對後更新 `public/calendar/major-exams.json`，並保留官方來源網址。校內段考與校外教學沒有單一全國資料源，請在行事曆的「新增事件」中建立；適用學校可以複選，未選學校代表適用全部學校。

| 資料 | 維護方式 | 來源或核對方式 |
|---|---|---|
| 國定假日 | 腳本與 GitHub Actions 自動同步 | 政府資料開放平臺的政府行政機關辦公日曆表 [1] |
| 學測、分科測驗 | 更新 `public/calendar/major-exams.json` | 大學入學考試中心年度簡章與公告 [2] |
| 國中教育會考 | 更新 `public/calendar/major-exams.json` | 國中教育會考官方公告 [3] |
| 校內段考、校外教學 | 在 App 中手動建立或編輯 | 以各校公告為準 |

## 本機開發

本機需要 Node.js 20 以上；GitHub Actions 發布流程使用 Node.js 24，以符合 GitHub Actions 的目前執行環境。第一次建立依賴時使用鎖定檔安裝：

```bash
npm ci
npm run dev
```

Vite 開發伺服器啟動後，請開啟：

```text
http://localhost:5173/TeachingRecord2/
```

由於本專案的 `base` 是 GitHub Pages 的 `/TeachingRecord2/`（與 repository 名稱相同），本機測試時也要保留這個路徑。

## 測試與建置

提交前至少執行以下指令：

```bash
npm test
npm run build
```

`npm test` 會驗證行事曆日期與事件、出缺勤複選與真正異常判定、學生停班／復課邊界與班別學校／分組 fallback、成績統計與歷史人數分母、學生卡與家長副本的隱私規則（不外洩其他學生與私人備註、小班級隱藏班平均）、認證碼綁定、段考範圍、影片連結與日期格式；`npm run build` 會產生 `dist/`。`dist/` 與 `node_modules/` 不應提交至 Git。

## GitHub Pages 部署

部署流程只會在 `main` 分支收到 push，或從 GitHub Actions 手動執行時啟動。流程會使用 Node.js 24、`npm ci` 安裝鎖定版本、執行 `npm test` 與 `npm run build`，再透過 GitHub Pages Actions 發布 `dist/`。建置與發布 job 分開，發布 job 明確使用 `pages: write` 與 `id-token: write`。

目前 workflow 使用 `actions/checkout@v7`、`actions/configure-pages@v5`、`actions/setup-node@v7`、`actions/upload-pages-artifact@v4` 與 `actions/deploy-pages@v5`。這些版本是為了配合 GitHub Actions runner 的 Node.js 24 執行環境；不要用 `ACTIONS_ALLOW_USE_UNSECURE_NODE_VERSION=true` 退回 Node.js 20。

第一次設定時，請在 GitHub repository 的 Settings → Pages 將 Source 設為 **GitHub Actions**。成功發布後網址為：

```text
https://yzhsage.github.io/TeachingRecord2/
```

若要發布本機修改，請先確認 `npm test` 與 `npm run build` 通過，再提交並推送至 `main`。Firebase Rules 不會由 GitHub Pages 自動發布，Rules 修改後仍須到 Firebase Console 手動發布。

## 備份建議

系統提供 JSON 匯出／匯入，但它是額外備份手段，不取代 Firebase 本身的資料保留策略。建議在大量修改班級、成績或收費資料前先按「備份」，並將下載的 JSON 保存於專案目錄以外的位置；下載的備份檔案不要提交至 Git。

## 參考來源

[1]: https://data.gov.tw/dataset/123662 "政府資料開放平臺：政府行政機關辦公日曆表"
[2]: https://www.ceec.edu.tw/ "大學入學考試中心"
[3]: https://www.k12ea.gov.tw/ "國中教育會考官方網站"
