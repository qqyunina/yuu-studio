// ⚙️ 設定你的 Supabase 連線資訊
// 在 Supabase 後台 → Project Settings → API 找到：
//   Project URL         → 貼到 supabaseUrl
//   Project API keys → anon public → 貼到 supabaseAnonKey
// （anon key 是設計成可公開的，放在前端安全無虞，資料由 RLS 政策保護）
window.YUU_CONFIG = {
  supabaseUrl: 'https://YOUR_PROJECT.supabase.co',
  supabaseAnonKey: 'YOUR_ANON_PUBLIC_KEY',
};
