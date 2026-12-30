import { supabase } from './supabaseClient.js';

// 把所有資料與照片打包成一個 zip 下載到自己的電腦（免費版沒有自動備份）
const TABLES = ['customers', 'treatments', 'photos', 'booking_requests', 'booking_days', 'booking_slots', 'price_items'];

async function readAll(table) {
  const key = table === 'booking_days' ? 'date' : 'id'; const out = [];
  for (let i = 0; ; i += 1000) {
    const { data, error } = await supabase.from(table).select('*').order(key, { ascending: true }).range(i, i + 999);
    if (error) throw new Error(error.message);
    out.push(...data);
    if (data.length < 1000) return out;
  }
}

const CRC = Uint32Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
function crc32(b) { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }

// 不壓縮的 zip（照片本來就壓縮過了）
export function zip(files) {
  const parts = []; const dir = []; let at = 0;
  const now = new Date();
  const time = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
  const date = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
  for (const f of files) {
    const name = new TextEncoder().encode(f.name); const crc = crc32(f.data); const n = f.data.length;
    const head = (sig, extra) => {
      const v = new DataView(new ArrayBuffer(extra ? 46 : 30)); let o = 0;
      const u2 = (x) => { v.setUint16(o, x, true); o += 2; }; const u4 = (x) => { v.setUint32(o, x, true); o += 4; };
      u4(sig); if (extra) u2(20); u2(20); u2(0x0800); u2(0); u2(time); u2(date); u4(crc); u4(n); u4(n); u2(name.length); u2(0);
      if (extra) { u2(0); u2(0); u2(0); u4(0); u4(at); }
      return new Uint8Array(v.buffer);
    };
    dir.push(head(0x02014b50, true), name);
    parts.push(head(0x04034b50, false), name, f.data);
    at += 30 + name.length + n;
  }
  const size = dir.reduce((s, x) => s + x.length, 0);
  const e = new DataView(new ArrayBuffer(22));
  e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true);
  e.setUint32(12, size, true); e.setUint32(16, at, true);
  return new Blob([...parts, ...dir, new Uint8Array(e.buffer)], { type: 'application/zip' });
}

const COLS = [['name', '姓名'], ['birthday', '生日'], ['gender', '性別'], ['contact', 'LINE/IG'], ['phone', '手機'], ['source', '如何得知'],
  ['skin_type', '肌膚類型'], ['medical_history', '病史'], ['drug_allergy', '藥物過敏'], ['drug_allergy_detail', '過敏藥物'], ['admin_note', '備註']];
const RCOLS = [['date', '施作日期'], ['retouch_terms', '補色期限'], ['pigment_needle', '色乳'], ['needle', '針'], ['amount', '金額'], ['notes', '施作備註']];
function csv(customers, treatments) {
  const cell = (x) => { let s = Array.isArray(x) ? x.join('、') : String(x ?? ''); if (/^[=+\-@]/.test(s)) s = "'" + s; return `"${s.replace(/"/g, '""')}"`; };
  // 手機號碼用 ="09…" 才不會在 Excel 裡掉了開頭的 0
  const val = (k, x) => (k === 'phone' && /^\d+$/.test(x || '') ? `"=""${x}"""` : cell(x));
  const rows = [[...COLS, ...RCOLS].map(([, t]) => cell(t))];
  for (const c of customers) {
    const ts = treatments.filter((t) => t.customer_id === c.id).sort((a, b) => ((a.date || '') < (b.date || '') ? -1 : 1));
    for (const t of ts.length ? ts : [{}]) rows.push([...COLS.map(([k]) => val(k, c[k])), ...RCOLS.map(([k]) => cell(t[k]))]);
  }
  return '\ufeff' + rows.map((r) => r.join(',')).join('\r\n');
}

export async function makeBackup(onProgress) {
  const db = {};
  for (const t of TABLES) { onProgress('讀取資料…'); db[t] = await readAll(t); }
  const enc = new TextEncoder();
  const files = [
    { name: '客人與施作記錄.csv', data: enc.encode(csv(db.customers, db.treatments)) },
    { name: 'data.json', data: enc.encode(JSON.stringify({ made_at: new Date().toISOString(), ...db })) },
  ];
  const failed = []; let done = 0;
  const queue = [...db.photos];
  const work = async () => {
    for (let p = queue.shift(); p; p = queue.shift()) {
      const { data, error } = await supabase.storage.from('photos').download(p.path);
      if (error || !data) failed.push(p.path);
      else {
        const who = (db.customers.find((c) => c.id === p.customer_id)?.name || '未知').replace(/[\\/:*?"<>|\s]+/g, '_');
        const day = db.treatments.find((t) => t.id === p.treatment_id)?.date || '未分類';
        files.push({ name: `照片/${who}_${p.customer_id.slice(0, 4)}/${day}_${p.path.split('/').pop()}`, data: new Uint8Array(await data.arrayBuffer()) });
      }
      onProgress(`下載照片 ${++done}/${db.photos.length}`);
    }
  };
  await Promise.all([work(), work(), work()]);
  return { blob: zip(files), failed, customers: db.customers.length, treatments: db.treatments.length, photos: db.photos.length };
}
