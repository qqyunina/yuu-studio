-- ============================================================
-- YUU STUDIO — Supabase 資料庫初始化
-- 在 Supabase 後台 → SQL Editor 貼上整段執行一次即可。
-- ⚠️ 執行完一定要接著執行 supabase-security.sql，否則任何註冊帳號的人都看得到客人資料。
-- ============================================================

-- ---------- 資料表 ----------
create table if not exists public.customers (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz default now(),
  updated_at timestamptz default now(),
  name text not null,
  birthday date,
  gender text,
  contact text,                     -- LINE ID / IG
  phone text,
  source text,                      -- 如何知道本店
  source_detail text,
  prev_tattoo text,                 -- 是否曾霧飄洗眉
  prev_tattoo_duration text,
  prev_tattoo_residue text,         -- 底色殘留
  skin_type text,
  recent_treatment text,            -- 近期療程
  recent_treatment_detail text,
  medical_history text[] default '{}',
  medical_other text,
  drug_allergy text,
  drug_allergy_detail text,
  pregnancy text,
  regular_medication text,
  regular_medication_detail text,
  consent_agreed boolean default false,
  signature text,                   -- 同意書電子簽名 (data URL)
  signed_date date,
  admin_note text                   -- 闆娘私人備註
);
-- 既有資料表補上 admin_note（重跑此檔可安全套用）
alter table public.customers add column if not exists admin_note text;

create table if not exists public.treatments (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid references public.customers(id) on delete cascade,
  created_at timestamptz default now(),
  date date,
  retouch_terms text,               -- 補色期限（方案）
  next_retouch_date date,           -- 下次建議補色日（用於提醒）
  pigment_needle text,              -- 色乳
  needle text,                      -- 針
  amount numeric,                   -- 金額
  notes text,                       -- 備註
  signature text                    -- 顧客簽名 (data URL, 選填)
);
-- 既有資料表補上 needle（重跑此檔可安全套用）
alter table public.treatments add column if not exists needle text;

create table if not exists public.photos (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid references public.customers(id) on delete cascade,
  treatment_id uuid references public.treatments(id) on delete cascade,  -- 歸屬的施作記錄
  created_at timestamptz default now(),
  path text not null,               -- Storage 內的檔案路徑
  type text default 'other',
  is_profile boolean default false
);
-- 既有資料表補上 treatment_id（重跑此檔可安全套用）
alter table public.photos add column if not exists treatment_id uuid references public.treatments(id) on delete cascade;

create index if not exists idx_treatments_customer on public.treatments(customer_id);
create index if not exists idx_photos_customer on public.photos(customer_id);

-- ---------- 開啟 Row Level Security ----------
alter table public.customers enable row level security;
alter table public.treatments enable row level security;
alter table public.photos enable row level security;

-- 顧客表：任何人都能「新增」(術前表單送出)，但只有登入的闆娘能讀取/修改/刪除
drop policy if exists "public insert customers" on public.customers;
create policy "public insert customers" on public.customers
  for insert to anon, authenticated with check (true);

drop policy if exists "authed read customers" on public.customers;
create policy "authed read customers" on public.customers
  for select to authenticated using (true);

drop policy if exists "authed update customers" on public.customers;
create policy "authed update customers" on public.customers
  for update to authenticated using (true) with check (true);

drop policy if exists "authed delete customers" on public.customers;
create policy "authed delete customers" on public.customers
  for delete to authenticated using (true);

-- 施作記錄、照片：只有登入的闆娘能操作
drop policy if exists "authed all treatments" on public.treatments;
create policy "authed all treatments" on public.treatments
  for all to authenticated using (true) with check (true);

drop policy if exists "authed all photos" on public.photos;
create policy "authed all photos" on public.photos
  for all to authenticated using (true) with check (true);

-- ---------- 照片儲存空間 (Storage) ----------
insert into storage.buckets (id, name, public)
values ('photos', 'photos', false)
on conflict (id) do nothing;

-- 只有登入的闆娘能上傳/檢視/刪除照片
drop policy if exists "authed manage photos" on storage.objects;
create policy "authed manage photos" on storage.objects
  for all to authenticated
  using (bucket_id = 'photos') with check (bucket_id = 'photos');

-- ============================================================
-- 預約系統
-- ============================================================

-- 每日狀態：有列 = 你設定過；status 'available' 可預約、'off' 休假日
-- 沒有列的日期 = 尚未開放預約（預設）
create table if not exists public.booking_days (
  date date primary key,
  status text not null default 'available',
  updated_at timestamptz default now()
);

-- 可預約時段；is_booked = true 表示你已標記為已約（顧客不可再選）
create table if not exists public.booking_slots (
  id uuid primary key default gen_random_uuid(),
  date date not null,
  time text not null,
  is_booked boolean default false,
  created_at timestamptz default now()
);
create index if not exists idx_slots_date on public.booking_slots(date);

-- 顧客預約申請（送出僅為申請，不會佔用時段）
create table if not exists public.booking_requests (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz default now(),
  name text not null,
  phone text not null,
  line_id text,                           -- LINE ID
  read_notes boolean default false,      -- 是否詳閱術前注意事項
  prev_tattoo text,                       -- 眉毛是否做過紋繡：否(首次)/是
  prev_tattoo_note text,
  preferred text[] default '{}',          -- 勾選的時段，如 ["2026-08-01 14:00"]
  status text default 'pending',          -- pending / confirmed / cancelled
  owner_note text
);
-- 既有資料表補上 line_id（重跑此檔可安全套用）
alter table public.booking_requests add column if not exists line_id text;

-- 價目表（後台可編輯）
create table if not exists public.price_items (
  id uuid primary key default gen_random_uuid(),
  sort int default 0,
  section text default '',       -- 區塊標題，如 BROWS / 舊客補色
  kind text default 'item',      -- 'item' 品項 | 'note' 區塊說明文字
  name text,                     -- 品項名稱；kind=note 時放整段說明
  original text,                 -- 原價（劃掉顯示），選填
  price text,                    -- 特價／價格
  note text,                     -- 品項小備註，選填
  created_at timestamptz default now()
);

alter table public.booking_days enable row level security;
alter table public.booking_slots enable row level security;
alter table public.booking_requests enable row level security;
alter table public.price_items enable row level security;

-- 日曆狀態、時段、價目表：任何人可讀（顧客看得到）；只有闆娘能改
do $$
declare t text;
begin
  foreach t in array array['booking_days','booking_slots','price_items'] loop
    execute format('drop policy if exists "public read %1$s" on public.%1$s', t);
    execute format('create policy "public read %1$s" on public.%1$s for select to anon, authenticated using (true)', t);
    execute format('drop policy if exists "authed write %1$s" on public.%1$s', t);
    execute format('create policy "authed write %1$s" on public.%1$s for all to authenticated using (true) with check (true)', t);
  end loop;
end $$;

-- 預約申請：任何人可送出(insert)，只有闆娘能讀取/修改/刪除
drop policy if exists "public insert requests" on public.booking_requests;
create policy "public insert requests" on public.booking_requests
  for insert to anon, authenticated with check (true);
drop policy if exists "authed read requests" on public.booking_requests;
create policy "authed read requests" on public.booking_requests
  for select to authenticated using (true);
drop policy if exists "authed update requests" on public.booking_requests;
create policy "authed update requests" on public.booking_requests
  for update to authenticated using (true) with check (true);
drop policy if exists "authed delete requests" on public.booking_requests;
create policy "authed delete requests" on public.booking_requests
  for delete to authenticated using (true);

-- 價目表預設內容（只在價目表為空時寫入，日後可在後台自行修改）
insert into public.price_items (sort, section, kind, name, original, price, note)
select v.* from (values
  (10, 'BROWS', 'item', '客製化・質感霧眉', '$8000', '$6000', ''),
  (20, 'BROWS', 'item', '客製化・男仕霧眉', '$8800', '$6600', ''),
  (30, 'BROWS', 'item', '改眉依程度', '', '另 +$0~$2000 不等', ''),
  (40, 'BROWS', 'note', '以上課程皆含眉型設計、霧眉操作、術後修護包，以及加贈 3 個月內補色乙次', '', '', ''),
  (50, '舊客補色', 'item', '6 個月內', '', '$2000', ''),
  (60, '舊客補色', 'item', '12 個月內', '', '$4800', ''),
  (70, '舊客補色', 'note', '定期補色可以保持眉毛最完美的狀態；課程皆含手把手修眉教學／眉毛護理知識', '', '', '')
) as v(sort, section, kind, name, original, price, note)
where not exists (select 1 from public.price_items);

-- ============================================================
-- 完成後：
-- 1. Authentication → Users → 手動新增一位闆娘帳號 (email + 密碼)
-- 2. Authentication → Providers → Email：關閉「Allow new users to sign up」
--    （避免陌生人註冊，只留你手動建立的帳號）
-- ============================================================
