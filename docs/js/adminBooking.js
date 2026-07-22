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
      const gone = !s;
      return `<button class="btn btn-sm req-slot-btn ${booked ? '' : 'btn-ghost'}" data-toggle="${esc(k)}" data-req="${r.id}" data-booked="${booked ? 1 : 0}" ${gone ? 'disabled' : ''}>${esc(k.replace(/-/g, '/'))}${gone ? '（時段已刪）' : booked ? '　✓已約，點此取消' : '　標記已約'}</button>`;
    }).join('');
    const cancelBtn = r.status === 'cancelled'
      ? `<button class="btn btn-ghost btn-sm" data-restore="${r.id}">恢復待處理</button>`
      : `<button class="btn btn-ghost btn-sm" data-cancel="${r.id}">取消預約</button>`;
    return `<div class="req-card ${r.status}">
      <div class="req-head"><span class="who">${esc(r.name)}　${esc(r.phone)}</span>
        <span class="req-status ${r.status}">${{ pending: '待處理', confirmed: '已確認', cancelled: '已取消' }[r.status]}</span></div>
      <div class="hint">送出：${esc((r.created_at || '').slice(0, 16).replace('T', ' '))}　｜　LINE：${esc(r.line_id || '—')}　｜　術前注意事項：${r.read_notes ? '已閱讀' : '未確認'}　｜　紋繡經驗：${esc(r.prev_tattoo || '')}</div>
      <div style="margin-top:8px">顧客勾選的時段（點按鈕切換「已約／取消」，標記已約會同時把此申請設為已確認）：<br />${slots || '—'}</div>
      <div style="margin-top:10px; display:flex; gap:8px; flex-wrap:wrap">
        ${cancelBtn}
        <button class="btn btn-danger btn-sm" data-del="${r.id}">刪除</button>
      </div></div>`;
  }).join('');

  $('reqList').querySelectorAll('[data-toggle]').forEach((b) => b.addEventListener('click', () =>
    toggleSlotBooked(b.dataset.toggle, b.dataset.req, b.dataset.booked === '1')));
  $('reqList').querySelectorAll('[data-cancel]').forEach((b) => b.addEventListener('click', () => setReqStatus(b.dataset.cancel, 'cancelled')));
  $('reqList').querySelectorAll('[data-restore]').forEach((b) => b.addEventListener('click', () => setReqStatus(b.dataset.restore, 'pending')));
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
async function toggleSlotBooked(key, reqId, currentlyBooked) {
  const s = findSlot(key);
  if (!s) return toastFn('找不到對應時段（可能已被刪除）', true);
  const nowBooked = !currentlyBooked;
  await supabase.from('booking_slots').update({ is_booked: nowBooked }).eq('id', s.id);
  if (nowBooked) {
    await supabase.from('booking_requests').update({ status: 'confirmed' }).eq('id', reqId);
    toastFn('已標記為已約並確認，記得通知顧客 ♡');
  } else {
    const req = d.requests.find((r) => r.id === reqId);
    const stillBooked = (req?.preferred || []).some((k) => { if (k === key) return false; const ss = findSlot(k); return ss && ss.is_booked; });
    if (!stillBooked) await supabase.from('booking_requests').update({ status: 'pending' }).eq('id', reqId);
    toastFn('已取消該時段的已約');
  }
  await refreshBooking();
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
  for (let day = 1; day <= dim; day++) {
    const date = ymd(b.y, b.m, day);
    const past = date < d.today;
    const st = past ? 'closed' : (d.days[date] || 'closed');
    const nSlots = (d.slots[date] || []).length;
    const cls = ['cal-cell', st, date === d.today ? 'today' : '', date === d.panelDate ? 'selected' : ''].filter(Boolean).join(' ');
    const style = [past ? '' : 'cursor:pointer', day === 1 && firstDow > 0 ? `grid-column-start:${firstDow + 1}` : ''].filter(Boolean).join(';');
    cells += `<div class="${cls}" ${past ? '' : `data-date="${date}"`} style="${style}">${day}${nSlots ? `<span class="picked"></span>` : ''}</div>`;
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
  const row = (p) => `
    <div class="price-edit-row" data-id="${p.id}">
      <input type="number" data-f="sort" value="${p.sort ?? 0}" title="排序（小的在前）" style="width:56px" />
      <input data-f="section" value="${esc(p.section || '')}" placeholder="區塊" style="width:100px" />
      <select data-f="kind">
        <option value="item" ${p.kind !== 'note' ? 'selected' : ''}>品項</option>
        <option value="note" ${p.kind === 'note' ? 'selected' : ''}>說明</option>
      </select>
      <input class="grow" data-f="name" value="${esc(p.name || '')}" placeholder="${p.kind === 'note' ? '說明文字' : '品項名稱'}" />
      <input data-f="original" value="${esc(p.original || '')}" placeholder="原價" style="width:84px" />
      <input data-f="price" value="${esc(p.price || '')}" placeholder="價格" style="width:96px" />
      <button class="btn btn-danger btn-sm" data-delprice="${p.id}">刪</button>
    </div>`;
  $('priceEditor').innerHTML = `
    ${d.prices.map(row).join('') || '<p class="hint">尚無項目</p>'}
    <div class="inline" style="margin-top:12px; gap:8px">
      <button class="btn btn-sm" id="addItem">＋ 新增品項</button>
      <button class="btn btn-ghost btn-sm" id="addNote">＋ 新增說明文字</button>
    </div>`;
  const lastSection = d.prices.length ? (d.prices[d.prices.length - 1].section || '') : '';
  const maxSort = d.prices.reduce((m, p) => Math.max(m, p.sort || 0), 0);
  $('addItem').addEventListener('click', async () => {
    await supabase.from('price_items').insert({ kind: 'item', section: lastSection, sort: maxSort + 10, name: '', price: '' });
    await refreshBooking();
  });
  $('addNote').addEventListener('click', async () => {
    await supabase.from('price_items').insert({ kind: 'note', section: lastSection, sort: maxSort + 10, name: '' });
    await refreshBooking();
  });
  $('priceEditor').querySelectorAll('[data-delprice]').forEach((b) => b.addEventListener('click', async () => {
    await supabase.from('price_items').delete().eq('id', b.dataset.delprice);
    await refreshBooking();
  }));
  // 修改後點其他處自動儲存
  $('priceEditor').querySelectorAll('input[data-f], select[data-f]').forEach((inp) => inp.addEventListener('change', async () => {
    const id = inp.closest('.price-edit-row').dataset.id;
    const val = inp.dataset.f === 'sort' ? (Number(inp.value) || 0) : inp.value;
    await supabase.from('price_items').update({ [inp.dataset.f]: val }).eq('id', id);
    const item = d.prices.find((x) => x.id === id); if (item) item[inp.dataset.f] = val;
  }));
}
