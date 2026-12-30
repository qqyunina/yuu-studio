# YÚU STUDIO ｜ 顧客管理網站

霧眉工作室的兩合一網站，純靜態前端 ＋ Supabase 後端，部署在 **GitHub Pages**（全免費）。

| 網址 | 用途 |
| --- | --- |
| `https://<帳號>.github.io/<repo>/` | 術前確認：顧客填個人資料、健康狀況、同意條款＋電子簽名 |
| `https://<帳號>.github.io/<repo>/booking.html` | 線上預約：價目表、雙月日曆、預約申請 |
| `https://<帳號>.github.io/<repo>/admin.html` | 闆娘後台（需登入）：顧客管理＋預約管理 |

---

## 一次性設定（跟著做約 15 分鐘）

### A. 建立 Supabase（放資料與照片，免費）

1. 到 <https://supabase.com> 註冊並「New project」，地區選「Northeast Asia (Tokyo)」較快。
2. 專案建好後 → 左側 **SQL Editor** → New query → 把本專案的 [`supabase-schema.sql`](supabase-schema.sql) 全部貼上 → **Run**。
3. 左側 **Authentication → Users → Add user**：輸入你的 email 和密碼（這就是後台登入帳號）。
   建好帳號後，再用同樣方式執行 [`supabase-security.sql`](supabase-security.sql)（只讓你的帳號看得到客人資料）。
4. **Authentication → Providers → Email**：把「Allow new users to sign up」**關掉**（只留你自己的帳號）。
5. 左側 **Project Settings → API**，複製兩個值：
   - **Project URL**
   - **anon public** key
6. 打開 [`docs/js/config.js`](docs/js/config.js)，把上面兩個值貼進去，存檔。

### B. 放上 GitHub Pages

1. 到 <https://github.com> 建一個新的 repository（可設 Private）。
2. 把本資料夾推上去（見下方指令）。
3. GitHub repo → **Settings → Pages** → Source 選「Deploy from a branch」→ Branch 選 `main`、資料夾選 **`/docs`** → Save。
4. 等一兩分鐘，Pages 會給你網址，開頭是 `https://<帳號>.github.io/<repo>/`。

推上 GitHub 的指令（在本資料夾執行）：

```bash
git remote add origin https://github.com/<你的帳號>/<repo>.git
git branch -M main
git push -u origin main
```

> `config.js` 內的 anon key 是設計成可公開的，放進 repo 沒問題；真正的資料由 Supabase 的 RLS 權限規則保護，只有登入的你能讀取。

---

## 本機預覽（可選）

```bash
node _serve.js
```

開 <http://localhost:4750>（後台 `/admin.html`）。`_serve.js` 只是本機預覽用，GitHub Pages 部署不需要它。

---

## 功能

- 術前確認表單（對應紙本服務同意書）＋注意事項條款全文＋手指電子簽名
- 顧客卡片：封面照片、姓名、生日、距上次施作天數
- 三種排序：最新登入 / 生日月份（1→12）/ 最久未回訪；姓名・電話搜尋
- 體質警示紅字（病史、藥物過敏、懷孕/哺乳、固定服藥、近期療程自動標示）
- 顧客詳細：術前資料（可編輯）、施作記錄（新增/刪除，可附每次顧客簽名）、照片上傳（可設封面）
- 施作記錄欄位：日期、補色期限、下次建議補色日、色乳/針、金額、備註
- 統計列：顧客總數、當月壽星、補色提醒（30 天內）、客戶來源
- QR code：顧客掃碼開啟術前確認表單

### 線上預約（booking.html ＋ 後台「預約」分頁）
- 價目表（後台可即時編輯）
- 雙月日曆，可左右切換；日期三狀態：可預約（可點）／休假日／尚未開放
- 顧客跨日複選 2～3 個時段送出申請＋姓名/電話/是否詳閱注意事項/紋繡經驗
- 送出僅為「申請」，不佔用時段；闆娘在後台「標記已約」後該時段才不可再選
- 後台預約管理：預約申請列表、開放時段/休假設定、每時段標記已約、價目表維護
- 定金/改期/取消規則以說明文字呈現（不串線上金流）

## 資料與備份

所有資料存在你的 Supabase 專案（資料表＋照片 Storage）。要備份可在 Supabase 後台 Table Editor 匯出 CSV，或 Storage 下載照片。

## 檔案結構

```
docs/            → 部署到 GitHub Pages 的靜態網站
  index.html     → 術前確認（顧客端）
  admin.html     → 闆娘後台
  js/config.js   → 你的 Supabase 連線設定（要填）
  js/            → 前端程式
  css/styles.css → 樣式
supabase-schema.sql → Supabase 初始化 SQL（跑一次）
_serve.js        → 本機預覽用（部署不需要）
```
