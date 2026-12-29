import { supabase, configured } from './supabaseClient.js';

const $ = (id) => document.getElementById(id);
const toast = $('toast');
const DOW = ['日', '一', '二', '三', '四', '五', '六'];
const MAX_PICK = 3;

const state = { base: null, today: '', days: {}, slots: {}, picked: [], expanded: null };

function showToast(msg, err = false) {
  toast.textContent = msg;
  toast.className = 'toast show' + (err ? ' err' : '');
  setTimeout(() => (toast.className = 'toast'), 3000);
}
// 2026-01-05 → 1 月 5 日（一）
const niceDate = (s) => { const [y, m, d] = s.split('-').map(Number); return `${m} 月 ${d} 日（${DOW[new Date(y, m - 1, d).getDay()]}）`; };
const niceKey = (k) => { const [date, time] = k.split(' '); return `${niceDate(date)} ${time}`; };
const pad = (n) => String(n).padStart(2, '0');
const ymd = (y, m, d) => `${y}-${pad(m)}-${pad(d)}`;
function addMonths(b, n) { const t = new Date(b.y, b.m - 1 + n, 1); return { y: t.getFullYear(), m: t.getMonth() + 1 }; }

// ---------- 讀取資料 ----------
async function loadData() {
  const now = new Date();
  state.today = ymd(now.getFullYear(), now.getMonth() + 1, now.getDate());
  state.base = { y: now.getFullYear(), m: now.getMonth() + 1 };
  const monthStart = ymd(state.base.y, state.base.m, 1);

  const [prices, days, slots] = await Promise.all([
    supabase.from('price_items').select('*').order('sort', { ascending: true }).order('created_at', { ascending: true }),
    supabase.from('booking_days').select('*').gte('date', monthStart),
    supabase.from('booking_slots').select('*').gte('date', monthStart).order('time', { ascending: true }),
  ]);
  renderPrices(prices.data || []);
  state.days = {};
  (days.data || []).forEach((d) => { state.days[d.date] = d.status; });
  state.slots = {};
  (slots.data || []).forEach((s) => { (state.slots[s.date] = state.slots[s.date] || []).push(s); });
}

function renderPrices(items) {
  if (!$('priceList')) return; // 目前預約頁未顯示價目表
  if (!items.length) { $('priceList').innerHTML = '<p class="hint">價目表準備中，歡迎私訊詢問</p>'; return; }
  const groups = []; const map = {};
  items.forEach((p) => {
    const key = p.section || '';
    if (!(key in map)) { map[key] = []; groups.push({ section: key, rows: map[key] }); }
    map[key].push(p);
  });
  $('priceList').innerHTML = groups.map((g) =>
    (g.section ? `<h4 class="price-section-h">${esc(g.section)}</h4>` : '') + g.rows.map(priceRow).join('')
  ).join('');
}
function priceRow(p) {
  if (p.kind === 'note') return `<p class="price-note">${esc(p.name || '')}</p>`;
  return `<div class="price-row">
    <span class="pname">${esc(p.name || '')}</span>
    ${p.note ? `<span class="pnote">${esc(p.note)}</span>` : ''}
    <span class="pdots"></span>
    <span class="pval">${p.original ? `<span class="porig">${esc(p.original)}</span>` : ''}${esc(p.price || '')}</span>
  </div>`;
}
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// ---------- 日曆 ----------
function statusOf(date) {
  if (date < state.today) return 'closed';
  return state.days[date] || 'closed';
}
function monthsCount() { return window.innerWidth < 640 ? 1 : 2; } // 手機只顯示一個月

function renderCalendar() {
  const b = state.base;
  const cnt = monthsCount();
  let html = ''; const labels = [];
  for (let i = 0; i < cnt; i++) { const mm = addMonths(b, i); html += monthHtml(mm.y, mm.m); labels.push(`${mm.m} 月`); }
  $('calRange').textContent = cnt === 1 ? `${b.y} 年 ${b.m} 月` : `${b.y} 年 ${labels.join(' – ')}`;
  $('calMonths').innerHTML = html;
  const now = new Date();
  $('calPrev').disabled = b.y === now.getFullYear() && b.m === now.getMonth() + 1;
  $('calMonths').querySelectorAll('.cal-cell.available').forEach((el) =>
    el.addEventListener('click', () => openDate(el.dataset.date)));
}
window.addEventListener('resize', () => { clearTimeout(window._cr); window._cr = setTimeout(renderCalendar, 150); });
function monthHtml(y, m) {
  const firstDow = new Date(y, m - 1, 1).getDay();
  const dim = new Date(y, m, 0).getDate();
  let cells = '';
  for (let d = 1; d <= dim; d++) {
    const date = ymd(y, m, d);
    const st = statusOf(date);
    const slots = state.slots[date] || [];
    const full = st === 'available' && slots.length > 0 && slots.every((s) => s.is_booked);
    const hasPick = state.picked.some((p) => p.startsWith(date + ' '));
    const cls = ['cal-cell', st, date === state.today ? 'today' : '', date === state.expanded ? 'selected' : '', full ? 'full' : ''].filter(Boolean).join(' ');
    const clickable = st === 'available';
    const offset = d === 1 && firstDow > 0 ? ` style="grid-column-start:${firstDow + 1}"` : '';
    const tag = st === 'off' ? '<small>休</small>' : full ? '<small>已滿</small>' : '';
    const inner = `${d}${tag}${hasPick ? '<span class="picked"></span>' : ''}`;
    cells += clickable
      ? `<button type="button" class="${cls}"${offset} data-date="${date}" aria-label="${m} 月 ${d} 日，${full ? '已滿' : '可預約'}">${inner}</button>`
      : `<div class="${cls}"${offset}>${inner}</div>`;
  }
  const dow = DOW.map((x) => `<div class="dow">${x}</div>`).join('');
  return `<div class="cal-month"><h3>${m} 月</h3><div class="cal-grid">${dow}${cells}</div></div>`;
}

function openDate(date) {
  state.expanded = date;
  renderCalendar();
  const slots = (state.slots[date] || []).slice().sort((a, b) => (a.time < b.time ? -1 : 1));
  const chips = slots.length
    ? slots.map((s) => {
        const key = `${date} ${s.time}`;
        const on = state.picked.includes(key);
        const cls = 'slot-chip' + (s.is_booked ? ' booked' : on ? ' on' : '');
        return `<button type="button" class="${cls}" ${s.is_booked ? 'disabled' : `data-key="${key}" aria-pressed="${on}"`}>${s.time}${s.is_booked ? ' 已約' : ''}</button>`;
      }).join('')
    : '<p class="hint">此日尚無開放時段</p>';
  $('slotsArea').innerHTML = `<div class="slots-panel">
    <div class="sp-title">${niceDate(date)} 可預約時段</div>
    <div class="slot-chips">${chips}</div></div>`;
  $('slotsArea').querySelectorAll('.slot-chip[data-key]').forEach((el) =>
    el.addEventListener('click', () => togglePick(el.dataset.key)));
}

function togglePick(key) {
  const i = state.picked.indexOf(key);
  if (i >= 0) state.picked.splice(i, 1);
  else {
    if (state.picked.length >= MAX_PICK) return showToast(`最多勾選 ${MAX_PICK} 個時段`, true);
    state.picked.push(key);
  }
  openDate(state.expanded);
  renderPicked();
}
function renderPicked() {
  const rows = state.picked.sort().map((k) =>
    `<li>${esc(niceKey(k))}<button type="button" data-key="${esc(k)}" aria-label="移除 ${esc(niceKey(k))}">移除</button></li>`);
  while (rows.length < MAX_PICK) rows.push('<li class="none">尚未選擇</li>');
  $('pickedList').innerHTML = rows.join('');
  $('pickedList').querySelectorAll('button').forEach((b) => b.addEventListener('click', () => togglePick(b.dataset.key)));
}

$('calPrev').addEventListener('click', () => { state.base = addMonths(state.base, -1); renderCalendar(); });
$('calNext').addEventListener('click', () => { state.base = addMonths(state.base, 1); renderCalendar(); });

// ---------- 表單 chips ----------
function syncChips() { document.querySelectorAll('.chip').forEach((c) => { const i = c.querySelector('input'); if (i) c.classList.toggle('on', i.checked); }); }
document.querySelectorAll('.chips[data-single]').forEach((g) => g.addEventListener('change', () => { syncChips(); updateConditionals(); }));
// 「我已詳閱」勾選框視覺同步（獨立於上方選項）
$('readNotes').addEventListener('change', (e) => e.target.closest('.chip').classList.toggle('on', e.target.checked));
// 霧眉前注意事項 dialog
$('notesLink').addEventListener('click', (e) => { e.preventDefault(); $('notesMask').classList.add('show'); });
$('notesClose').addEventListener('click', () => $('notesMask').classList.remove('show'));
$('notesMask').addEventListener('click', (e) => { if (e.target === $('notesMask')) $('notesMask').classList.remove('show'); });
function updateConditionals() {
  document.querySelectorAll('[data-show-when]').forEach((el) => {
    const [name, cond] = el.dataset.showWhen.split('=');
    const c = document.querySelector(`[name="${name}"]:checked`);
    el.style.display = c && c.value === cond ? '' : 'none';
  });
}
syncChips(); updateConditionals();

// ---------- 送出 ----------
$('bookForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = e.target;
  if (!f.name.value.trim()) return showToast('請填寫姓名', true);
  if (!f.phone.value.trim()) return showToast('請填寫電話', true);
  if (!state.picked.length) return showToast('請至少勾選一個預約時段（建議 2～3 個）', true);
  if (!$('readNotes').checked) return showToast('請先確認已詳閱術前注意事項', true);
  if (!configured) return showToast('系統尚未設定完成，請聯繫工作室', true);

  const rec = {
    name: f.name.value.trim(), phone: f.phone.value.trim(), line_id: f.line.value.trim(), read_notes: true,
    prev_tattoo: (f.querySelector('[name="prevTattoo"]:checked') || {}).value || '否（首次）',
    preferred: state.picked.slice().sort(), status: 'pending',
  };
  const btn = $('bookSubmit'); btn.disabled = true; btn.textContent = '送出中…';
  const { error } = await supabase.from('booking_requests').insert(rec);
  if (error) { showToast('送出失敗：' + error.message, true); btn.disabled = false; btn.textContent = '送出預約申請'; return; }
  document.querySelector('.wrap').innerHTML = `
    <div class="done-screen">
      <h2>已收到預約申請</h2>
      <p>我們會盡快與您確認時間並通知您。<br />完成訂金 $1000 匯款後，預約才算成功哦。</p>
      <ul class="picked-list">${state.picked.map((k) => `<li>${esc(niceKey(k))}</li>`).join('')}</ul>
    </div>`;
  window.scrollTo({ top: 0, behavior: 'smooth' });
});

// ---------- 啟動 ----------
(async function init() {
  if (!configured) {
    showToast('系統尚未設定（js/config.js）', true);
    renderPicked();
    state.base = { y: new Date().getFullYear(), m: new Date().getMonth() + 1 };
    renderCalendar();
    return;
  }
  renderPicked();
  await loadData();
  renderCalendar();
})();
