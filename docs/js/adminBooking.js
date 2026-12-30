import { supabase } from './supabaseClient.js';

const $ = (id) => document.getElementById(id);
const DOW = ['日', '一', '二', '三', '四', '五', '六'];
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const pad = (n) => String(n).padStart(2, '0');
const ymd = (y, m, d) => `${y}-${pad(m)}-${pad(d)}`;
const addMonths = (b, n) => { const t = new Date(b.y, b.m - 1 + n, 1); return { y: t.getFullYear(), m: t.getMonth() + 1 }; };

let toastFn = () => {};
const d = { requests: [], days: {}, slots: {}, prices: [], cal: null, today: '', panelDate: null, tpl: null, pick: [], redo: false };

export function setToast(fn) { toastFn = fn; }

export async function refreshBooking() {
  const now = new Date();
  d.today = ymd(now.getFullYear(), now.getMonth() + 1, now.getDate());
  // 每月 20 號開放下個月，所以 20 號起直接停在下個月
  if (!d.cal) d.cal = addMonths({ y: now.getFullYear(), m: now.getMonth() + 1 }, now.getDate() >= 20 ? 1 : 0);
  const [req, days, slots, prices] = await Promise.all([
    supabase.from('booking_requests').select('*').order('created_at', { ascending: false }),
    supabase.from('booking_days').select('*'),
    allSlots(),
    supabase.from('price_items').select('*').order('sort', { ascending: true }).order('created_at', { ascending: true }),
  ]);
  d.requests = req.data || [];
  d.days = {}; (days.data || []).forEach((x) => (d.days[x.date] = x.status));
  d.slots = {}; slots.forEach((s) => (d.slots[s.date] = d.slots[s.date] || []).push(s));
  d.prices = prices.data || [];
  if (!d.tpl) d.tpl = loadTpl();
  renderRequests(); renderCal(); renderPrices();
  updateBadge();
  return !(req.error || days.error || slots.failed); // 有任何一項沒讀到就回 false
}

// 資料庫一次最多回 1000 筆，時段多了要分批讀完
async function allSlots() {
  const out = [];
  for (let i = 0; ; i += 1000) {
    const { data, error } = await supabase.from('booking_slots').select('*')
      .order('time', { ascending: true }).order('id', { ascending: true }).range(i, i + 999);
    if (error) { toastFn('時段讀取失敗：' + error.message, true); out.failed = true; return out; }
    out.push(...data);
    if (data.length < 1000) return out;
  }
}

function updateBadge() {
  const n = d.requests.filter((r) => r.status === 'pending').length;
  const b = $('bkBadge');
  if (b) { b.textContent = n; b.style.display = n ? '' : 'none'; }
  $('reqCount').textContent = d.requests.length ? `待處理 ${n}／共 ${d.requests.length}` : '';
}

// ---------- 預約申請 ----------
function renderRequests() {
  if (!d.requests.length) { $('reqList').innerHTML = '<p class="empty">目前沒有預約申請</p>'; return; }
  $('reqList').innerHTML = d.requests.map((r) => {
    const slots = (r.preferred || []).map((k) => {
      const s = findSlot(k);
      const booked = s && s.is_booked;
      return `<div class="req-slot"><span>${esc(k.replace(/-/g, '/'))}${booked ? '<span class="req-status confirmed">已約</span>' : ''}</span>
        ${s ? `<button class="btn btn-sm ${booked ? 'btn-ghost' : ''}" data-toggle="${esc(k)}" data-req="${r.id}" data-booked="${booked ? 1 : 0}">${booked ? '取消已約' : '標記已約'}</button>` : '<span class="hint">時段已刪</span>'}</div>`;
    }).join('');
    const cancelBtn = r.status === 'cancelled'
      ? `<button class="btn btn-ghost btn-sm" data-restore="${r.id}">恢復待處理</button>`
      : `<button class="btn btn-ghost btn-sm" data-cancel="${r.id}">取消預約</button>`;
    return `<div class="req-card ${esc(r.status)}">
      <div>
        <p><span class="who">${esc(r.name)}</span><span class="req-status ${esc(r.status)}">${{ pending: '待處理', confirmed: '已確認', cancelled: '已取消' }[r.status] || ''}</span></p>
        <p>${esc(r.phone)}　LINE ${esc(r.line_id || '—')}</p>
        <p class="hint">紋繡經驗：${esc(r.prev_tattoo || '')}<br />術前注意事項：${r.read_notes ? '已閱讀' : '未確認'}<br />送出：${esc((r.created_at || '').slice(0, 16).replace('T', ' '))}</p>
        <div class="acts">${cancelBtn}<button class="btn btn-danger btn-sm" data-del="${r.id}">刪除</button></div>
      </div>
      <div><p class="hint">顧客勾選的時段（標記已約會同時把此申請設為已確認）</p>${slots || '—'}</div></div>`;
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
    toastFn('已標記為已約並確認，記得通知顧客');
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
    const style = day === 1 && firstDow > 0 ? ` style="grid-column-start:${firstDow + 1}"` : '';
    const inner = `${day}${st === 'off' ? '<small>休</small>' : ''}${nSlots ? '<span class="picked"></span>' : ''}`;
    cells += past ? `<div class="${cls}"${style}>${inner}</div>` : `<button type="button" class="${cls}"${style} data-date="${date}">${inner}</button>`;
  }
  $('admCal').innerHTML = `<div class="cal-grid">${cells}</div>`;
  $('admCal').querySelectorAll('.cal-cell[data-date]').forEach((el) => el.addEventListener('click', () => openDayPanel(el.dataset.date)));
  $('admCalPrev').disabled = b.y === new Date().getFullYear() && b.m === new Date().getMonth() + 1;
  if (!d.panelDate) renderMonthPanel();
}

// ---------- 整月一次開放 ----------
const HOURS = Array.from({ length: 11 }, (_, i) => `${10 + i}:00`);

// 每個星期幾平常開放的時間：week[0]＝週日…week[6]＝週六，空的就是公休
// 先用這台裝置記住的，沒有就從以前開過的時段推算
const WEEK = [1, 2, 3, 4, 5, 6, 0]; // 畫面從週一排到週日
function loadTpl() {
  const read = (k) => { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } };
  const saved = read('yuu_week');
  if (Array.isArray(saved) && saved.length === 7 && saved.every(Array.isArray)) return { week: saved };
  const old = read('yuu_tpl'); // 舊版：固定公休＋每天同樣時段
  if (old && Array.isArray(old.times) && Array.isArray(old.off)) {
    return { week: DOW.map((_, i) => (old.off.includes(i) ? [] : [...old.times].sort())) };
  }
  return { week: DOW.map((_, i) => {
    const dates = Object.keys(d.slots).filter((x) => dowOf(x) === i); const count = {};
    dates.forEach((x) => new Set(d.slots[x].map((v) => v.time)).forEach((t) => (count[t] = (count[t] || 0) + 1)));
    return Object.keys(count).filter((t) => count[t] * 2 >= dates.length).sort();
  }) };
}
function saveTpl() { localStorage.setItem('yuu_week', JSON.stringify(d.tpl.week)); }
const usualTimes = () => [...new Set(d.tpl.week.flat())].sort();
function dowOf(date) { const [y, m, x] = date.split('-').map(Number); return new Date(y, m - 1, x).getDay(); }

// 算出這個月要改什麼（還沒寫入）
function planMonth(cal, redo) {
  const plan = { days: [], add: [], del: [], open: 0, off: 0 };
  const asked = new Set(d.requests.filter((r) => r.status !== 'cancelled').flatMap((r) => r.preferred || []));
  const dim = new Date(cal.y, cal.m, 0).getDate();
  for (let i = 1; i <= dim; i++) {
    const date = ymd(cal.y, cal.m, i);
    if (date <= d.today || (d.days[date] && !redo)) continue;
    const now = d.slots[date] || [];
    const want = d.tpl.week[dowOf(date)];
    const isOff = !want.length;
    // 已約、或有顧客申請中的時段一律保留
    const keep = now.filter((s) => s.is_booked || asked.has(`${date} ${s.time}`));
    now.forEach((s) => { if (!want.includes(s.time) && !keep.includes(s)) plan.del.push(s.id); });
    want.forEach((time) => { if (!now.some((s) => s.time === time)) plan.add.push({ date, time, is_booked: false }); });
    const status = isOff && !keep.length ? 'off' : 'available';
    plan[status === 'off' ? 'off' : 'open']++;
    plan.days.push({ date, status, updated_at: new Date().toISOString() });
  }
  return plan;
}

function renderMonthPanel() {
  const { m } = d.cal; const { week } = d.tpl; const { pick } = d;
  const plan = planMonth(d.cal, d.redo);
  const ready = week.some((t) => t.length);
  const hasSet = Object.keys(d.days).some((x) => x > d.today && x.startsWith(`${d.cal.y}-${pad(m)}-`));
  const names = WEEK.filter((i) => pick.includes(i)).map((i) => DOW[i]).join('、');
  const chip = (x) => {
    const n = pick.filter((i) => week[i].includes(x)).length;
    const all = n === pick.length;
    return `<button type="button" class="slot-chip ${all ? 'on' : n ? 'some' : ''}" data-t="${esc(x)}" aria-pressed="${all ? 'true' : n ? 'mixed' : 'false'}">${esc(x)}</button>`;
  };
  $('dayPanel').innerHTML = `
    <h3>一次開放 ${m} 月</h3>
    <p class="lab">1. 選星期幾（可多選）</p>
    <div class="slot-chips week">${WEEK.map((i) => `<button type="button" class="slot-chip ${pick.includes(i) ? 'on' : ''}" data-w="${i}" aria-pressed="${pick.includes(i)}" aria-label="週${DOW[i]}">${DOW[i]}</button>`).join('')}</div>
    <p class="lab">2. ${pick.length ? `選週${names}開放的時間` : '選開放的時間'}</p>
    ${pick.length ? `
    <div class="slot-chips times">${[...new Set([...HOURS, ...usualTimes()])].sort().map(chip).join('')}</div>
    ${pick.some((i) => week[i].some((x) => pick.some((j) => !week[j].includes(x)))) ? '<p class="hint">虛線的時間只有其中幾天有開，點一下會全部開放。</p>' : ''}
    <div class="add-slot"><input type="time" id="tplTime" aria-label="其他時間" /><button type="button" class="btn btn-ghost btn-sm" id="tplAdd">加入其他時間</button></div>
    ${pick.some((i) => week[i].length) ? `<button type="button" class="btn btn-ghost btn-sm" id="tplOff">週${names}改成公休</button>` : ''}` : '<p class="hint">先點上面的星期幾。</p>'}
    <p class="lab">每週的安排</p>
    <div class="week-list">${WEEK.map((i) => `<button type="button" class="week-row ${pick.includes(i) ? 'on' : ''}" data-only="${i}"><span>週${DOW[i]}</span><span>${week[i].length ? week[i].map(esc).join('　') : '公休'}</span></button>`).join('')}</div>
    ${hasSet ? `<label class="chip redo ${d.redo ? 'on' : ''}"><input type="checkbox" id="redo" ${d.redo ? 'checked' : ''} />已設定過的日子也重新套用</label>
    <p class="hint">${d.redo ? '個別調整過的日子會被蓋掉；已約、或有顧客申請的時段會保留。' : '已設定過的日子不會更動。'}</p>` : ''}
    <button type="button" class="btn btn-block" id="applyMonth" ${plan.days.length && ready ? '' : 'disabled'}>${!ready ? '請先選星期和時間' : plan.days.length ? `開放 ${m} 月` : `${m} 月都設定好了`}</button>
    <p class="hint">${plan.days.length && ready ? `會設定 ${plan.open} 天可預約、${plan.off} 天公休。` : ''}臨時休假或某天時間不同，點日曆上的日期單獨改。</p>`;

  const P = $('dayPanel');
  const setTime = (x, on) => {
    pick.forEach((i) => { if (week[i].includes(x) !== on) flip(week[i], x); });
    saveTpl(); renderMonthPanel();
  };
  P.querySelectorAll('[data-w]').forEach((b) => b.addEventListener('click', () => { flip(pick, Number(b.dataset.w)); renderMonthPanel(); }));
  P.querySelectorAll('[data-only]').forEach((b) => b.addEventListener('click', () => { d.pick = [Number(b.dataset.only)]; renderMonthPanel(); }));
  P.querySelectorAll('[data-t]').forEach((b) => b.addEventListener('click', () => setTime(b.dataset.t, !pick.every((i) => week[i].includes(b.dataset.t)))));
  $('tplAdd')?.addEventListener('click', () => {
    const v = $('tplTime').value;
    if (!v) return toastFn('請選擇時間', true);
    setTime(v, true);
  });
  $('tplOff')?.addEventListener('click', () => { pick.forEach((i) => (week[i] = [])); saveTpl(); renderMonthPanel(); });
  $('redo')?.addEventListener('change', (e) => { d.redo = e.target.checked; renderMonthPanel(); });
  $('applyMonth').addEventListener('click', applyMonth);
}
function flip(arr, v) { const i = arr.indexOf(v); if (i >= 0) arr.splice(i, 1); else arr.push(v); arr.sort(); }

async function applyMonth() {
  const cal = d.cal; const redo = d.redo;
  if (redo && !confirm(`重新套用 ${cal.m} 月？個別調整過的日子會被蓋掉。`)) return;
  const btn = $('applyMonth'); btn.disabled = true; btn.textContent = '設定中…';
  // 先拿最新資料，避免蓋到剛進來的申請；沒讀完整就不寫入
  if (!await refreshBooking()) return toastFn('連線不穩，沒有更動任何時段，請再試一次', true);
  const again = $('applyMonth'); if (again) { again.disabled = true; again.textContent = '設定中…'; }
  const plan = planMonth(cal, redo);
  const run = async () => {
    for (let i = 0; i < plan.del.length; i += 100) {
      const { error } = await supabase.from('booking_slots').delete().in('id', plan.del.slice(i, i + 100)); if (error) return error;
    }
    if (plan.add.length) { const { error } = await supabase.from('booking_slots').insert(plan.add); if (error) return error; }
    if (plan.days.length) { const { error } = await supabase.from('booking_days').upsert(plan.days); if (error) return error; }
    return null;
  };
  const error = await run();
  if (!error) d.redo = false;
  await refreshBooking();
  if (error) toastFn('設定失敗，請再按一次：' + error.message, true);
  else toastFn(`${cal.m} 月已開放 ${plan.open} 天`);
}

function openDayPanel(date) {
  d.panelDate = date; renderCal();
  const st = d.days[date] || 'closed';
  const slots = (d.slots[date] || []).slice().sort((a, b) => (a.time < b.time ? -1 : 1));
  const slotRows = slots.map((s) => `
    <div class="slot-row">
      <span>${esc(s.time)} ${s.is_booked ? '<span class="req-status confirmed">已約</span>' : ''}</span>
      <span class="acts">
        <button class="btn btn-ghost btn-sm" data-toggle="${s.id}" data-b="${s.is_booked ? 1 : 0}">${s.is_booked ? '取消已約' : '標記已約'}</button>
        <button class="btn btn-danger btn-sm" data-delslot="${s.id}">刪除</button>
      </span></div>`).join('');
  const usual = d.tpl.week[dowOf(date)];
  const more = (usual.length ? usual : usualTimes()).filter((t) => !slots.some((s) => s.time === t));
  $('dayPanel').innerHTML = `
    <button type="button" class="back" id="backMonth">‹ 回到整月設定</button>
    <h3>${date.replace(/-/g, '/')}（${DOW[dowOf(date)]}）</h3>
    <p class="lab">本日狀態</p>
    <div class="chips" id="statusChips">
      <label class="chip ${st === 'available' ? 'on' : ''}"><input type="radio" name="dstatus" value="available" ${st === 'available' ? 'checked' : ''} />可預約</label>
      <label class="chip ${st === 'off' ? 'on' : ''}"><input type="radio" name="dstatus" value="off" ${st === 'off' ? 'checked' : ''} />休假日</label>
      <label class="chip ${st === 'closed' ? 'on' : ''}"><input type="radio" name="dstatus" value="closed" ${st === 'closed' ? 'checked' : ''} />尚未開放</label>
    </div>
    <div id="slotMgr" style="${st === 'available' ? '' : 'display:none'}">
      <p class="lab">可預約時段</p>
      <div>${slotRows || '<p class="hint">尚未新增時段</p>'}</div>
      ${more.length ? `<div class="slot-chips times quick">${more.map((t) => `<button type="button" class="slot-chip" data-quick="${esc(t)}">＋ ${esc(t)}</button>`).join('')}</div>` : ''}
      <div class="add-slot"><input type="time" id="newTime" aria-label="新增時段的時間" /><button class="btn btn-sm" id="addSlot">新增時段</button></div>
    </div>`;

  $('statusChips').addEventListener('change', async (e) => {
    const v = e.target.value;
    if (v === 'closed') await supabase.from('booking_days').delete().eq('date', date);
    else await supabase.from('booking_days').upsert({ date, status: v, updated_at: new Date().toISOString() });
    // 改成可預約、又還沒有時段時，直接帶入這個星期幾平常的時段
    if (v === 'available' && !slots.length && usual.length) {
      await supabase.from('booking_slots').insert(usual.map((time) => ({ date, time, is_booked: false })));
    }
    await refreshBooking(); openDayPanel(date);
  });
  $('backMonth').addEventListener('click', () => { d.panelDate = null; renderCal(); });
  $('dayPanel').querySelectorAll('[data-quick]').forEach((b) => b.addEventListener('click', async () => {
    b.disabled = true;
    await supabase.from('booking_slots').insert({ date, time: b.dataset.quick, is_booked: false });
    await refreshBooking(); openDayPanel(date);
  }));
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

$('admCalPrev').addEventListener('click', () => { d.cal = addMonths(d.cal, -1); d.panelDate = null; d.redo = false; renderCal(); });
$('admCalNext').addEventListener('click', () => { d.cal = addMonths(d.cal, 1); d.panelDate = null; d.redo = false; renderCal(); });

// ---------- 價目表管理 ----------
function renderPrices() {
  const row = (p) => `
    <div class="price-edit-row" data-id="${p.id}">
      <input type="number" data-f="sort" value="${p.sort ?? 0}" title="排序（小的在前）" />
      <input data-f="section" value="${esc(p.section || '')}" placeholder="區塊" />
      <select data-f="kind">
        <option value="item" ${p.kind !== 'note' ? 'selected' : ''}>品項</option>
        <option value="note" ${p.kind === 'note' ? 'selected' : ''}>說明</option>
      </select>
      <input data-f="name" value="${esc(p.name || '')}" placeholder="${p.kind === 'note' ? '說明文字' : '品項名稱'}" />
      <input data-f="original" value="${esc(p.original || '')}" placeholder="原價" />
      <input data-f="price" value="${esc(p.price || '')}" placeholder="價格" />
      <button class="btn btn-danger btn-sm" data-delprice="${p.id}">刪除</button>
    </div>`;
  $('priceEditor').innerHTML = `
    ${d.prices.map(row).join('') || '<p class="hint">尚無項目</p>'}
    <div class="acts">
      <button class="btn btn-sm" id="addItem">新增品項</button>
      <button class="btn btn-ghost btn-sm" id="addNote">新增說明文字</button>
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
