import { supabase } from './supabaseClient.js';

const $ = (id) => document.getElementById(id);
const DOW = ['日', '一', '二', '三', '四', '五', '六'];
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const pad = (n) => String(n).padStart(2, '0');
const ymd = (y, m, d) => `${y}-${pad(m)}-${pad(d)}`;
const addMonths = (b, n) => { const t = new Date(b.y, b.m - 1 + n, 1); return { y: t.getFullYear(), m: t.getMonth() + 1 }; };

let toastFn = () => {};
const d = { requests: [], days: {}, slots: {}, prices: [], cal: null, today: '', panelDate: null };

export function setToast(fn) { toastFn = fn; }

export async function refreshBooking() {
  const now = new Date();
  d.today = ymd(now.getFullYear(), now.getMonth() + 1, now.getDate());
  if (!d.cal) d.cal = { y: now.getFullYear(), m: now.getMonth() + 1 };
  const [req, days, slots, prices] = await Promise.all([
    supabase.from('booking_requests').select('*').order('created_at', { ascending: false }),
    supabase.from('booking_days').select('*'),
    supabase.from('booking_slots').select('*').order('time', { ascending: true }),
    supabase.from('price_items').select('*').order('sort', { ascending: true }).order('created_at', { ascending: true }),
  ]);
  d.requests = req.data || [];
  d.days = {}; (days.data || []).forEach((x) => (d.days[x.date] = x.status));
  d.slots = {}; (slots.data || []).forEach((s) => (d.slots[s.date] = d.slots[s.date] || []).push(s));
  d.prices = prices.data || [];
  renderRequests(); renderCal(); renderPrices();
  updateBadge();
}

function updateBadge() {
  const n = d.requests.filter((r) => r.status === 'pending').length;
  const b = $('bkBadge');
  if (b) { b.textContent = n; b.style.display = n ? '' : 'none'; }
  $('reqCount').textContent = d.requests.length ? `（待處理 ${n}／共 ${d.requests.length}）` : '';
}

// ---------- 預約申請 ----------
function renderRequests() {
  if (!d.requests.length) { $('reqList').innerHTML = '<p class="empty" style="padding:24px">目前沒有預約申請</p>'; return; }
  $('reqList').innerHTML = d.requests.map((r) => {
    const slots = (r.preferred || []).map((k) => {
      const s = findSlot(k);
      const booked = s && s.is_booked;
      return `<button class="btn btn-sm req-slot-btn ${booked ? 'btn-ghost' : ''}" data-mark="${esc(k)}" data-id="${r.id}" ${booked ? 'disabled' : ''}>${esc(k.replace(/-/g, '/'))}${booked ? '（已約）' : ' ✓標記已約'}</button>`;
    }).join('');
    return `<div class="req-card ${r.status}">
      <div class="req-head"><span class="who">${esc(r.name)}　${esc(r.phone)}</span>
        <span class="req-status ${r.status}">${{ pending: '待處理', confirmed: '已確認', cancelled: '已取消' }[r.status]}</span></div>
      <div class="hint">送出：${esc((r.created_at || '').slice(0, 16).replace('T', ' '))}　｜　術前注意事項：${r.read_notes ? '已閱讀' : '未確認'}　｜　紋繡經驗：${esc(r.prev_tattoo || '')}${r.prev_tattoo_note ? '（' + esc(r.prev_tattoo_note) + '）' : ''}</div>
      <div style="margin-top:8px">勾選時段（點下方按鈕標記為已約並確認）：<br />${slots || '—'}</div>
      <div style="margin-top:10px; display:flex; gap:8px; flex-wrap:wrap">
        <button class="btn btn-ghost btn-sm" data-confirm="${r.id}">標記已確認</button>
        <button class="btn btn-ghost btn-sm" data-cancel="${r.id}">取消</button>
        <button class="btn btn-danger btn-sm" data-del="${r.id}">刪除</button>
      </div></div>`;
  }).join('');

  $('reqList').querySelectorAll('[data-mark]').forEach((b) => b.addEventListener('click', () => markSlotBooked(b.dataset.mark, b.dataset.id)));
  $('reqList').querySelectorAll('[data-confirm]').forEach((b) => b.addEventListener('click', () => setReqStatus(b.dataset.confirm, 'confirmed')));
  $('reqList').querySelectorAll('[data-cancel]').forEach((b) => b.addEventListener('click', () => setReqStatus(b.dataset.cancel, 'cancelled')));
  $('reqList').querySelectorAll('[data-del]').forEach((b) => b.addEventListener('click', async () => {
    if (!confirm('刪除這筆預約申請？')) return;
    await supabase.from('booking_requests').delete().eq('id', b.dataset.del);
    await refreshBooking();
  }));
}

function findSlot(key) {
  const [date, time] = key.split(' ');
  return (d.slots[date] || []).find((s) => s.time === time) || null;
}
async function markSlotBooked(key, reqId) {
  const s = findSlot(key);
  if (!s) return toastFn('找不到對應時段（可能已被調整），請到下方時段管理處理', true);
  await supabase.from('booking_slots').update({ is_booked: true }).eq('id', s.id);
  await supabase.from('booking_requests').update({ status: 'confirmed' }).eq('id', reqId);
  await refreshBooking();
  toastFn('已標記為已約並確認，記得通知顧客 ♡');
}
async function setReqStatus(id, status) {
  await supabase.from('booking_requests').update({ status }).eq('id', id);
  await refreshBooking();
}

// ---------- 時段管理日曆 ----------
function renderCal() {
  const b = d.cal;
  $('admCalRange').textContent = `${b.y} 年 ${b.m} 月`;
  const firstDow = new Date(b.y, b.m - 1, 1).getDay();
  const dim = new Date(b.y, b.m, 0).getDate();
  let cells = DOW.map((x) => `<div class="dow">${x}</div>`).join('');
  for (let i = 0; i < firstDow; i++) cells += '<div class="cal-cell empty"></div>';
  for (let day = 1; day <= dim; day++) {
    const date = ymd(b.y, b.m, day);
    const past = date < d.today;
    const st = past ? 'closed' : (d.days[date] || 'closed');
    const nSlots = (d.slots[date] || []).length;
    const cls = ['cal-cell', st, date === d.today ? 'today' : '', date === d.panelDate ? 'selected' : ''].filter(Boolean).join(' ');
    cells += `<div class="${cls}" ${past ? '' : `data-date="${date}"`} style="${past ? '' : 'cursor:pointer'}">${day}${nSlots ? `<span class="picked"></span>` : ''}</div>`;
  }
  $('admCal').innerHTML = `<div class="cal-grid">${cells}</div>`;
  $('admCal').querySelectorAll('.cal-cell[data-date]').forEach((el) => el.addEventListener('click', () => openDayPanel(el.dataset.date)));
  $('admCalPrev').disabled = b.y === new Date().getFullYear() && b.m === new Date().getMonth() + 1;
}

function openDayPanel(date) {
  d.panelDate = date; renderCal();
  const st = d.days[date] || 'closed';
  const slots = (d.slots[date] || []).slice().sort((a, b) => (a.time < b.time ? -1 : 1));
  const slotRows = slots.map((s) => `
    <div class="inline" style="justify-content:space-between; padding:6px 0; border-bottom:1px solid var(--line)">
      <span>${esc(s.time)} ${s.is_booked ? '<span class="req-status confirmed">已約</span>' : ''}</span>
      <span style="display:flex; gap:6px">
        <button class="btn btn-ghost btn-sm" data-toggle="${s.id}" data-b="${s.is_booked ? 1 : 0}">${s.is_booked ? '取消已約' : '標記已約'}</button>
        <button class="btn btn-danger btn-sm" data-delslot="${s.id}">刪</button>
      </span></div>`).join('');
  $('dayPanel').innerHTML = `
    <div style="font-weight:600; margin-bottom:10px">${date.replace(/-/g, '/')}</div>
    <label>本日狀態</label>
    <div class="chips" id="statusChips">
      <label class="chip ${st === 'available' ? 'on' : ''}"><input type="radio" name="dstatus" value="available" ${st === 'available' ? 'checked' : ''} />可預約</label>
      <label class="chip ${st === 'off' ? 'on' : ''}"><input type="radio" name="dstatus" value="off" ${st === 'off' ? 'checked' : ''} />休假日</label>
      <label class="chip ${st === 'closed' ? 'on' : ''}"><input type="radio" name="dstatus" value="closed" ${st === 'closed' ? 'checked' : ''} />尚未開放</label>
    </div>
    <div id="slotMgr" style="margin-top:14px; ${st === 'available' ? '' : 'display:none'}">
      <label>可預約時段</label>
      <div>${slotRows || '<p class="hint">尚未新增時段</p>'}</div>
      <div class="inline" style="margin-top:10px"><input type="time" id="newTime" class="grow" /><button class="btn btn-sm" id="addSlot">新增時段</button></div>
    </div>`;

  $('statusChips').addEventListener('change', async (e) => {
    const v = e.target.value;
    if (v === 'closed') await supabase.from('booking_days').delete().eq('date', date);
    else await supabase.from('booking_days').upsert({ date, status: v, updated_at: new Date().toISOString() });
    await refreshBooking(); openDayPanel(date);
  });
  const add = $('addSlot');
  if (add) add.addEventListener('click', async () => {
    const t = $('newTime').value;
    if (!t) return toastFn('請選擇時間', true);
    if (slots.some((s) => s.time === t)) return toastFn('已有相同時段', true);
    await supabase.from('booking_slots').insert({ date, time: t, is_booked: false });
    await refreshBooking(); openDayPanel(date);
  });
  $('dayPanel').querySelectorAll('[data-toggle]').forEach((b) => b.addEventListener('click', async () => {
    await supabase.from('booking_slots').update({ is_booked: b.dataset.b !== '1' }).eq('id', b.dataset.toggle);
    await refreshBooking(); openDayPanel(date);
  }));
  $('dayPanel').querySelectorAll('[data-delslot]').forEach((b) => b.addEventListener('click', async () => {
    await supabase.from('booking_slots').delete().eq('id', b.dataset.delslot);
    await refreshBooking(); openDayPanel(date);
  }));
}

$('admCalPrev').addEventListener('click', () => { d.cal = addMonths(d.cal, -1); renderCal(); });
$('admCalNext').addEventListener('click', () => { d.cal = addMonths(d.cal, 1); renderCal(); });

// ---------- 價目表管理 ----------
function renderPrices() {
  const rows = d.prices.map((p) => `
    <div class="inline" style="padding:8px 0; border-bottom:1px solid var(--line); gap:8px">
      <input class="grow" data-f="name" data-id="${p.id}" value="${esc(p.name || '')}" placeholder="項目" />
      <input data-f="price" data-id="${p.id}" value="${esc(p.price || '')}" placeholder="價格" style="width:110px" />
      <input class="grow" data-f="note" data-id="${p.id}" value="${esc(p.note || '')}" placeholder="說明（選填）" />
      <button class="btn btn-danger btn-sm" data-delprice="${p.id}">刪</button>
    </div>`).join('');
  $('priceEditor').innerHTML = `${rows || '<p class="hint">尚無項目</p>'}
    <div class="inline" style="margin-top:12px; gap:8px">
      <input class="grow" id="np_name" placeholder="項目，如：公主霧眉" />
      <input id="np_price" placeholder="價格，如：$4800" style="width:110px" />
      <input class="grow" id="np_note" placeholder="說明（選填）" />
      <button class="btn btn-sm" id="addPrice">新增</button>
    </div>`;
  $('addPrice').addEventListener('click', async () => {
    if (!$('np_name').value.trim()) return toastFn('請輸入項目名稱', true);
    await supabase.from('price_items').insert({
      name: $('np_name').value.trim(), price: $('np_price').value.trim(), note: $('np_note').value.trim(),
      sort: d.prices.length,
    });
    await refreshBooking();
  });
  $('priceEditor').querySelectorAll('[data-delprice]').forEach((b) => b.addEventListener('click', async () => {
    await supabase.from('price_items').delete().eq('id', b.dataset.delprice);
    await refreshBooking();
  }));
  // 失焦即存
  $('priceEditor').querySelectorAll('input[data-id]').forEach((inp) => inp.addEventListener('change', async () => {
    await supabase.from('price_items').update({ [inp.dataset.f]: inp.value }).eq('id', inp.dataset.id);
    const item = d.prices.find((x) => x.id === inp.dataset.id); if (item) item[inp.dataset.f] = inp.value;
  }));
}
