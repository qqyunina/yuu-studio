-- ============================================================
-- YUU STUDIO — 安全性設定
-- 1. 只有「闆娘名單」裡的帳號能看客人資料與照片（光是註冊帳號看不到任何東西）
-- 2. 照片空間限制：私人、單檔 5MB、只收 JPG
-- 在 Supabase → SQL Editor 貼上整段執行。可重複執行，不會更動客人資料。
-- 如果重跑過 supabase-schema.sql，最後一定要再跑一次這個檔案。
-- ============================================================
begin;

create table if not exists public.admins (user_id uuid primary key references auth.users(id) on delete cascade);
alter table public.admins enable row level security; -- 不給任何規則＝從網站完全碰不到
revoke all on public.admins from anon, authenticated;

-- 第一次執行：剛好只有一個帳號時，自動設為闆娘；不只一個就停下來列出來，不做任何更動
do $$
declare n int; who text;
begin
  if not exists (select 1 from public.admins) then
    select count(*), string_agg(email::text, '、' order by created_at) into n, who from auth.users;
    if n <> 1 then
      raise exception '目前有 % 個帳號：%。請先確認哪些是自己的，刪掉不認識的帳號後再執行。', n, coalesce(who, '（無）');
    end if;
    insert into public.admins select id from auth.users;
  end if;
end $$;

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = '' as
$$ select exists (select 1 from public.admins where user_id = auth.uid()) $$;
revoke all on function public.is_admin() from public, anon;
grant execute on function public.is_admin() to authenticated;

-- 客人資料
drop policy if exists "authed read customers" on public.customers;
create policy "authed read customers" on public.customers for select to authenticated using ((select public.is_admin()));
drop policy if exists "authed update customers" on public.customers;
create policy "authed update customers" on public.customers for update to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));
drop policy if exists "authed delete customers" on public.customers;
create policy "authed delete customers" on public.customers for delete to authenticated using ((select public.is_admin()));

-- 預約申請
drop policy if exists "authed read requests" on public.booking_requests;
create policy "authed read requests" on public.booking_requests for select to authenticated using ((select public.is_admin()));
drop policy if exists "authed update requests" on public.booking_requests;
create policy "authed update requests" on public.booking_requests for update to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));
drop policy if exists "authed delete requests" on public.booking_requests;
create policy "authed delete requests" on public.booking_requests for delete to authenticated using ((select public.is_admin()));

-- 施作記錄、照片記錄
drop policy if exists "authed all treatments" on public.treatments;
create policy "authed all treatments" on public.treatments for all to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));
drop policy if exists "authed all photos" on public.photos;
create policy "authed all photos" on public.photos for all to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));

-- 日曆、時段、價目表：大家可看，只有闆娘能改
do $$
declare t text;
begin
  foreach t in array array['booking_days','booking_slots','price_items'] loop
    execute format('drop policy if exists "authed write %1$s" on public.%1$s', t);
    execute format('create policy "authed write %1$s" on public.%1$s for all to authenticated using ((select public.is_admin())) with check ((select public.is_admin()))', t);
  end loop;
end $$;

-- 照片檔案
update storage.buckets set public = false, file_size_limit = 5242880, allowed_mime_types = array['image/jpeg'] where id = 'photos';
drop policy if exists "authed manage photos" on storage.objects;
create policy "authed manage photos" on storage.objects for all to authenticated
  using (bucket_id = 'photos' and (select public.is_admin())) with check (bucket_id = 'photos' and (select public.is_admin()));

-- 開放網站存取資料表（2026 年起的新專案不會自動開放；看得到哪些資料仍由上面的規則決定）
grant select on public.booking_days, public.booking_slots, public.price_items to anon;
grant insert on public.customers, public.booking_requests to anon;
grant select, insert, update, delete on public.customers, public.treatments, public.photos,
  public.booking_days, public.booking_slots, public.booking_requests, public.price_items to authenticated;

commit;

-- 結果：列出能登入後台看資料的帳號，應該只有你自己
select u.email as "闆娘帳號", u.created_at as "建立時間" from public.admins a join auth.users u on u.id = a.user_id;
