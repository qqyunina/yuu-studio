import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const cfg = window.YUU_CONFIG || {};
export const configured =
  !!cfg.supabaseUrl &&
  !!cfg.supabaseAnonKey &&
  !cfg.supabaseUrl.includes('YOUR_') &&
  !cfg.supabaseAnonKey.includes('YOUR_');

export const supabase = configured
  ? createClient(cfg.supabaseUrl, cfg.supabaseAnonKey)
  : null;

// 尚未設定時給明確提示，避免整頁壞掉
export function assertConfigured() {
  if (!configured) {
    throw new Error('尚未設定 Supabase 連線（請編輯 js/config.js）');
  }
}
