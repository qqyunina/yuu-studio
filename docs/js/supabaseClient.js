import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const cfg = window.YUU_CONFIG || {};
export const configured =
  !!cfg.supabaseUrl &&
  !!cfg.supabaseAnonKey &&
  !cfg.supabaseUrl.includes('YOUR_') &&
  !cfg.supabaseAnonKey.includes('YOUR_');

// 後台專用：登入失效時 supabase-js 會默默改用訪客身分，讀到空白、寫入也不會報錯。
// 這裡直接擋下來並回報錯誤，避免畫面顯示「已儲存」但其實沒存到。
const isAdmin = !!document.getElementById('loginView');
async function adminFetch(input, init = {}) {
  const url = String(input?.url || input);
  const auth = new Headers(init.headers).get('Authorization');
  const guest = !auth || auth === `Bearer ${cfg.supabaseAnonKey}`;
  if (guest && /\/(rest|storage)\/v1\//.test(url)) {
    window.dispatchEvent(new Event('yuu:expired'));
    const message = '登入已失效，請重新登入';
    return new Response(JSON.stringify({ message, error: message, code: 'EXPIRED' }), { status: 401, headers: { 'Content-Type': 'application/json' } });
  }
  return fetch(input, init);
}

export const supabase = configured
  ? createClient(cfg.supabaseUrl, cfg.supabaseAnonKey, isAdmin ? { global: { fetch: adminFetch } } : {})
  : null;

// 尚未設定時給明確提示，避免整頁壞掉
export function assertConfigured() {
  if (!configured) {
    throw new Error('尚未設定 Supabase 連線（請編輯 js/config.js）');
  }
}
