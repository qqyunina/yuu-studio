-- ============================================================
-- YUU STUDIO — Supabase 資料庫初始化
-- 在 Supabase 後台 → SQL Editor 貼上整段執行一次即可。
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
  signed_date date
);

create table if not exists public.treatments (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid references public.customers(id) on delete cascade,
  created_at timestamptz default now(),
  date date,
  retouch_terms text,               -- 補色期限（方案）
  next_retouch_date date,           -- 下次建議補色日（用於提醒）
  pigment_needle text,              -- 色乳 / 針
  amount numeric,                   -- 金額
  notes text,                       -- 備註
  signature text                    -- 顧客簽名 (data URL, 選填)
);

create table if not exists public.photos (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid references public.customers(id) on delete cascade,
  created_at timestamptz default now(),
  path text not null,               -- Storage 內的檔案路徑
  type text default 'other',
  is_profile boolean default false
);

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
-- 完成後：
-- 1. Authentication → Users → 手動新增一位闆娘帳號 (email + 密碼)
-- 2. Authentication → Providers → Email：關閉「Allow new users to sign up」
--    （避免陌生人註冊，只留你手動建立的帳號）
-- ============================================================
