import { createSignaturePad } from './signature.js';
import { supabase, configured } from './supabaseClient.js';
import { refreshBooking, setToast } from './adminBooking.js';
import { shrink, thumbPath } from './photoTools.js';
import { makeBackup } from './backup.js';

const $ = (id) => document.getElementById(id);
const toast = $('toast');
const state = { sort: 'created', q: '', customers: [], treatments: [], photos: [], signed: {} };

function showToast(msg, err = false) {
  toast.textContent = msg;
  toast.className = 'toast show' + (err ? ' err' : '');
  setTimeout(() => (toast.className = 'toast'), 3000);
}
setToast(showToast);
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const money = (n) => (n == null || n === '' ? '—' : '$' + Number(n).toLocaleString());

// ---------- 衍生欄位 ----------
function daysSince(dateStr) {
  if (!dateStr) return null;
  const then = new Date(dateStr + 'T00:00:00');
  const now = new Date(); now.setHours(0, 0, 0, 0);
  return Math.floor((now - then) / 86400000);
}
function birthMonth(b) { const m = /^\d{4}-(\d{2})-\d{2}/.exec(b || ''); return m ? parseInt(m[1], 10) : null; }
function redFlags(c) {
  const f = [];
  (c.medical_history || []).filter((x) => x && x !== '無').forEach((m) => f.push(m === '其他' ? `其他病史：${c.medical_other || ''}` : m));
  if (c.drug_allergy === '是') f.push(`藥物過敏${c.drug_allergy_detail ? '：' + c.drug_allergy_detail : ''}`);
  if (c.pregnancy === '是') f.push('懷孕/哺乳期');
  if (c.regular_medication === '是') f.push(`固定服藥${c.regular_medication_detail ? '：' + c.regular_medication_detail : ''}`);
  if (c.recent_treatment === '是') f.push(`近期療程${c.recent_treatment_detail ? '：' + c.recent_treatment_detail : ''}`);
  return f;
}
function lastDateOf(cid) {
  const ds = state.treatments.filter((t) => t.customer_id === cid && t.date).map((t) => t.date).sort();
  return ds.length ? ds[ds.length - 1] : null;
}
function profileOf(cid) {
  const ps = state.photos.filter((p) => p.customer_id === cid);
  return ps.find((p) => p.is_profile) || ps[0] || null;
}

// ---------- 登入 ----------
function showLogin() { $('loginView').style.display = ''; $('appView').style.display = 'none'; }
function showApp() { $('loginView').style.display = 'none'; $('appView').style.display = ''; }

$('loginForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!configured) return showToast('尚未設定 Supabase（請編輯 js/config.js）', true);
  const { error } = await supabase.auth.signInWithPassword({ email: $('email').value.trim(), password: $('pw').value });
  if (error) return showToast('登入失敗：' + error.message, true);
  $('pw').value = '';
  boot();
});

$('logoutBtn').addEventListener('click', async () => { await supabase.auth.signOut(); showLogin(); });

// 登入失效：收起開著的視窗、回到登入畫面並說明
window.addEventListener('yuu:expired', () => {
  if ($('appView').style.display === 'none') return;
  closeModal(); closeDialog(); showLogin();
  showToast('登入已失效，請重新登入。剛才的修改可能沒有存到', true);
});

// ---------- 讀取資料 ----------
async function fetchAll() {
  const [c, t, p] = await Promise.all([
    supabase.from('customers').select('*'),
    supabase.from('treatments').select('id,customer_id,date,next_retouch_date'),
    supabase.from('photos').select('id,customer_id,path,is_profile'),
  ]);
  if (c.error) throw c.error;
  state.customers = c.data || [];
  state.treatments = t.data || [];
  state.photos = p.data || [];
  await cacheProfileUrls();
}

async function cacheProfileUrls() {
  await signThumbs(state.customers.map((c) => profileOf(c.id)).filter(Boolean).map((p) => p.path));
}

// ---------- 照片網址（私人空間，網址一小時後失效） ----------
const bucket = () => supabase.storage.from('photos');
const FRESH = 50 * 60 * 1000;
const freshUrl = (key) => { const x = state.signed[key]; return x && Date.now() - x.at < FRESH ? x.url : ''; };
const thumbUrl = (path) => freshUrl(thumbPath(path));
async function sign(paths) {
  if (!paths.length) return [];
  const { data } = await bucket().createSignedUrls(paths, 3600);
  return paths.map((_, i) => data?.[i]?.signedUrl || '');
}
// 顯示用小圖；早期上傳、沒有小圖的照片才用原圖
async function signThumbs(paths) {
  const need = [...new Set(paths)].filter((p) => !thumbUrl(p));
  const urls = await sign(need.map(thumbPath));
  const old = need.filter((_, i) => !urls[i]);
  const oldUrls = await sign(old);
  need.forEach((p, i) => {
    const url = urls[i] || oldUrls[old.indexOf(p)];
    if (url) state.signed[thumbPath(p)] = { url, at: Date.now() };
  });
}
// 連同小圖一起刪；沒刪成功就回報，不要繼續刪資料
async function removeFiles(paths) {
  if (!paths.length) return true;
  const { error } = await bucket().remove(paths.flatMap((p) => [p, thumbPath(p)]));
  if (error) showToast('照片刪除失敗，請再試一次：' + error.message, true);
  return !error;
}

// ---------- 統計列 ----------
function renderStats() {
  const month = new Date().getMonth() + 1;
  const src = {};
  state.customers.forEach((c) => { const k = c.source || '未填'; src[k] = (src[k] || 0) + 1; });
  const stars = state.customers.filter((c) => birthMonth(c.birthday) === month)
    .sort((a, b) => (a.birthday.slice(8) < b.birthday.slice(8) ? -1 : 1));
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const due = [];
  state.customers.forEach((c) => {
    const next = state.treatments.filter((t) => t.customer_id === c.id && t.next_retouch_date)
      .map((t) => t.next_retouch_date).sort()[0];
    if (!next) return;
    const diff = Math.floor((new Date(next + 'T00:00:00') - today) / 86400000);
    if (diff <= 30) due.push({ name: c.name, diff });
  });
  due.sort((a, b) => a.diff - b.diff);

  const li = (a, b = '', cls = '') => `<li><span>${esc(a)}</span><span class="${cls}">${esc(b)}</span></li>`;
  const none = (t) => `<p class="hint" style="margin-top:6px">${t}</p>`;
  const starParts = stars.length ? `<ul>${stars.map((b) => li(b.name, b.birthday.slice(5).replace('-', '/'))).join('')}</ul>` : none('本月無壽星');
  const dueParts = due.length ? `<ul>${due.map((r) => li(r.name, r.diff < 0 ? '已過期' : r.diff + ' 天', r.diff < 0 ? 'late' : '')).join('')}</ul>` : none('近期無');
  const srcParts = Object.keys(src).length ? `<ul>${Object.entries(src).map(([k, v]) => li(k, v + ' 位')).join('')}</ul>` : none('—');
  $('statsRow').innerHTML = `
    <div class="stat"><div class="l">顧客總數</div><div class="n">${state.customers.length}</div></div>
    <div class="stat"><div class="l">${month} 月壽星</div>${starParts}</div>
    <div class="stat"><div class="l">補色提醒（30 天內）</div>${dueParts}</div>
    <div class="stat"><div class="l">客戶來源</div>${srcParts}</div>`;
}

// ---------- 顧客列表 ----------
function renderGrid() {
  const q = state.q.trim().toLowerCase();
  let list = state.customers.map((c) => ({
    ...c, _last: lastDateOf(c.id), _days: daysSince(lastDateOf(c.id)),
    _bmonth: birthMonth(c.birthday), _flags: redFlags(c), _photo: profileOf(c.id),
  }));
  if (q) list = list.filter((c) => (c.name || '').toLowerCase().includes(q) || (c.phone || '').includes(q));

  if (state.sort === 'birthday') {
    list.sort((a, b) => {
      if (a._bmonth == null) return 1; if (b._bmonth == null) return -1;
      if (a._bmonth !== b._bmonth) return a._bmonth - b._bmonth;
      return (a.birthday || '').slice(8) < (b.birthday || '').slice(8) ? -1 : 1;
    });
  } else if (state.sort === 'lastTreatment') {
    list.sort((a, b) => { if (a._days == null) return 1; if (b._days == null) return -1; return b._days - a._days; });
  } else {
    list.sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
  }

  $('empty').style.display = list.length ? 'none' : '';
  $('grid').innerHTML = list.map((c) => {
    const url = c._photo ? thumbUrl(c._photo.path) : null;
    const photo = url ? `<img class="cust-photo" src="${esc(url)}" alt="" loading="lazy" />`
      : `<span class="cust-photo placeholder">${esc((c.name || '?').slice(0, 1))}</span>`;
    const days = c._days == null ? '<span class="cust-meta">尚無施作紀錄</span>' : `距上次施作 <b>${c._days}</b> 天`;
    const flags = c._flags.length ? `<span class="flags">${c._flags.slice(0, 3).map(esc).join('、')}</span>` : '';
    const bday = c.birthday ? c.birthday.replace(/-/g, '/') : '—';
    return `<button type="button" class="cust-card" data-id="${c.id}">${photo}
      <span class="cust-name">${esc(c.name)}</span>
      <span class="cust-line cust-meta">生日 ${bday}</span>
      <span class="cust-line">${days}</span>${flags}</button>`;
  }).join('');
  $('grid').querySelectorAll('.cust-card').forEach((el) => el.addEventListener('click', () => openCustomer(el.dataset.id)));
}

$('search').addEventListener('input', (e) => { state.q = e.target.value; clearTimeout(window._st); window._st = setTimeout(renderGrid, 180); });
$('sortSeg').addEventListener('click', (e) => {
  const btn = e.target.closest('button'); if (!btn) return;
  state.sort = btn.dataset.sort;
  $('sortSeg').querySelectorAll('button').forEach((b) => b.classList.toggle('on', b === btn));
  renderGrid();
});

// ---------- 導覽切換 ----------
$('navtabs').addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b) return;
  $('navtabs').querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
  const v = b.dataset.view;
  $('view-customers').style.display = v === 'customers' ? '' : 'none';
  $('view-booking').style.display = v === 'booking' ? '' : 'none';
  if (v === 'booking') refreshBooking();
});

// ---------- 顧客詳細 ----------
const mask = $('modalMask');
let current = null;
function closeModal() { mask.classList.remove('show'); current = null; }
$('modalClose').addEventListener('click', closeModal);
mask.addEventListener('click', (e) => { if (e.target === mask) closeModal(); });
$('mTabs').addEventListener('click', (e) => {
  const btn = e.target.closest('button'); if (!btn) return;
  $('mTabs').querySelectorAll('button').forEach((b) => b.classList.toggle('on', b === btn));
  ['info', 'rec', 'note'].forEach((t) => ($(`tab-${t}`).style.display = t === btn.dataset.tab ? '' : 'none'));
});

async function loadCurrent(id) {
  const [c, t, p] = await Promise.all([
    supabase.from('customers').select('*').eq('id', id).single(),
    supabase.from('treatments').select('*').eq('customer_id', id).order('date', { ascending: false }),
    supabase.from('photos').select('*').eq('customer_id', id).order('created_at', { ascending: false }),
  ]);
  const failed = c.error || t.error || p.error;
  if (failed || !c.data) {
    if (failed?.code === 'EXPIRED') return false; // 已經回到登入畫面
    const gone = !c.data && (!c.error || c.error.code === 'PGRST116');
    showToast(gone ? '找不到這位客人，可能已經刪除' : '讀取失敗，請檢查網路後再試一次', true);
    if (gone) refresh().catch(() => {});
    return false;
  }
  const cust = c.data;
  cust.treatments = t.data || [];
  cust.photos = p.data || [];
  // 照片簽名網址
  await signThumbs(cust.photos.map((x) => x.path));
  current = cust;
  return true;
}

async function openCustomer(id) {
  if (!await loadCurrent(id)) return;
  $('mName').textContent = current.name;
  renderWarn();
  $('mTabs').querySelector('button').click();
  renderInfo(); renderRecords(); renderNote();
  mask.classList.add('show');
}
function renderWarn() {
  const flags = redFlags(current);
  $('mWarn').innerHTML = flags.length ? `<div class="warn-box"><div class="t">施作前注意</div>${flags.map(esc).join('、')}</div>` : '';
}

const YN = (v) => (v === '是' ? '<b class="danger-text">是</b>' : esc(v || '否'));

function renderInfo(edit = false) {
  const c = current;
  if (!edit) {
    const mh = (c.medical_history || []).join('、') || '無';
    $('tab-info').innerHTML = `
      <dl class="kv">
        <dt>姓名</dt><dd>${esc(c.name)}</dd>
        <dt>生日</dt><dd>${c.birthday ? c.birthday.replace(/-/g, '/') : '—'}</dd>
        <dt>性別</dt><dd>${esc(c.gender || '—')}</dd>
        <dt>LINE/IG</dt><dd>${esc(c.contact || '—')}</dd>
        <dt>手機</dt><dd>${esc(c.phone || '—')}</dd>
        <dt>如何得知</dt><dd>${esc(c.source || '—')}${c.source_detail ? '（' + esc(c.source_detail) + '）' : ''}</dd>
        <dt>曾霧飄洗眉</dt><dd>${esc(c.prev_tattoo)}${c.prev_tattoo === '是' ? `（${esc(c.prev_tattoo_duration || '?')}，底色殘留：${esc(c.prev_tattoo_residue)}）` : ''}</dd>
        <dt>肌膚類型</dt><dd>${esc(c.skin_type || '—')}</dd>
        <dt>近期療程</dt><dd>${YN(c.recent_treatment)}${c.recent_treatment_detail ? '：' + esc(c.recent_treatment_detail) : ''}</dd>
        <dt>病史</dt><dd>${esc(mh)}${c.medical_other ? '（' + esc(c.medical_other) + '）' : ''}</dd>
        <dt>藥物過敏</dt><dd>${YN(c.drug_allergy)}${c.drug_allergy_detail ? '：' + esc(c.drug_allergy_detail) : ''}</dd>
        <dt>懷孕/哺乳</dt><dd>${YN(c.pregnancy)}</dd>
        <dt>固定服藥</dt><dd>${YN(c.regular_medication)}${c.regular_medication_detail ? '：' + esc(c.regular_medication_detail) : ''}</dd>
        <dt>填表日期</dt><dd>${esc(c.signed_date || (c.created_at || '').slice(0, 10))}</dd>
        <dt>同意簽名</dt><dd>${c.signature ? '<button class="btn btn-ghost btn-sm" id="viewSig">檢視簽名</button>' : '—'}</dd>
      </dl>
      <div class="acts">
        <button class="btn btn-ghost btn-sm" id="editInfo">編輯資料</button>
        <button class="btn btn-danger btn-sm" id="delCust">刪除顧客</button>
      </div>`;
    if (c.signature) $('viewSig').addEventListener('click', () => openDialog('同意書簽名', `<img class="sig-img" src="${esc(c.signature)}" alt="同意書簽名" />`));
    $('editInfo').addEventListener('click', () => renderInfo(true));
    $('delCust').addEventListener('click', deleteCustomer);
    return;
  }
  const opt = (name, values, cur) => `<select name="${name}">${values.map((v) => `<option ${v === cur ? 'selected' : ''}>${v}</option>`).join('')}</select>`;
  $('tab-info').innerHTML = `
    <label>姓名</label><input name="name" value="${esc(c.name)}" />
    <div class="inline"><div class="grow"><label>生日</label><input type="date" name="birthday" value="${esc(c.birthday)}" /></div>
    <div class="grow"><label>性別</label>${opt('gender', ['', '女', '男'], c.gender)}</div></div>
    <label>LINE / IG</label><input name="contact" value="${esc(c.contact)}" />
    <label>手機</label><input name="phone" value="${esc(c.phone)}" />
    <label>如何得知</label><div class="inline"><div class="grow">${opt('source', ['', '社群媒體', '親友介紹', '其他'], c.source)}</div>
    <input class="grow" name="source_detail" value="${esc(c.source_detail)}" placeholder="補充" /></div>
    <label>肌膚類型</label>${opt('skin_type', ['', '油性', '乾性', '中性', '混合性', '敏感性'], c.skin_type)}
    <label>近期療程</label><div class="inline">${opt('recent_treatment', ['否', '是'], c.recent_treatment)}<input class="grow" name="recent_treatment_detail" value="${esc(c.recent_treatment_detail)}" placeholder="說明" /></div>
    <label>藥物過敏</label><div class="inline">${opt('drug_allergy', ['無', '是'], c.drug_allergy)}<input class="grow" name="drug_allergy_detail" value="${esc(c.drug_allergy_detail)}" placeholder="說明" /></div>
    <label>懷孕/哺乳</label>${opt('pregnancy', ['否', '是'], c.pregnancy)}
    <label>固定服藥</label><div class="inline">${opt('regular_medication', ['無', '是'], c.regular_medication)}<input class="grow" name="regular_medication_detail" value="${esc(c.regular_medication_detail)}" placeholder="說明" /></div>
    <label>病史（逗號分隔）</label><input name="_mh" value="${esc((c.medical_history || []).join('，'))}" />
    <input name="medical_other" value="${esc(c.medical_other)}" placeholder="其他病史說明" />
    <div class="acts">
      <button class="btn btn-sm" id="saveInfo">儲存</button>
      <button class="btn btn-ghost btn-sm" id="cancelInfo">取消</button>
    </div>`;
  $('cancelInfo').addEventListener('click', () => renderInfo(false));
  $('saveInfo').addEventListener('click', async () => {
    const pane = $('tab-info');
    const get = (n) => pane.querySelector(`[name="${n}"]`).value;
    const patch = { updated_at: new Date().toISOString() };
    ['name', 'birthday', 'gender', 'contact', 'phone', 'source', 'source_detail', 'skin_type',
     'recent_treatment', 'recent_treatment_detail', 'drug_allergy', 'drug_allergy_detail', 'pregnancy',
     'regular_medication', 'regular_medication_detail', 'medical_other'].forEach((n) => (patch[n] = get(n)));
    patch.birthday = patch.birthday || null;
    patch.medical_history = get('_mh').split(/[，,、]/).map((s) => s.trim()).filter(Boolean);
    if (!patch.medical_history.length) patch.medical_history = ['無'];
    const { error } = await supabase.from('customers').update(patch).eq('id', c.id);
    if (error) return showToast('儲存失敗：' + error.message, true);
    Object.assign(current, patch);
    renderWarn(); renderInfo(false); await refresh(); showToast('已儲存');
  });
}

async function deleteCustomer() {
  const c = current;
  if (!confirm(`確定要刪除「${c.name}」的所有資料嗎？此動作無法復原。`)) return;
  const paths = (c.photos || []).map((p) => p.path);
  if (!await removeFiles(paths)) return;
  const { error } = await supabase.from('customers').delete().eq('id', c.id);
  if (error) return showToast('刪除失敗：' + error.message, true);
  closeModal(); await refresh(); showToast('已刪除');
}

// ---------- 施作記錄 ----------
function renderRecords() {
  const c = current;
  const cards = c.treatments.map((t) => {
    const photos = c.photos.filter((p) => p.treatment_id === t.id);
    const thumbs = photos.map((p) => `
      <div class="photo-item">
        <img class="viewPhoto" data-path="${esc(p.path)}" src="${esc(thumbUrl(p.path))}" alt="施作照片" loading="lazy" />
        <div class="pacts">${p.is_profile ? '<span>封面照片</span>' : `<button class="setProf" data-id="${p.id}">設封面</button>`}
        <button class="delPhoto" data-id="${p.id}" data-path="${esc(p.path)}">刪除</button></div>
      </div>`).join('');
    return `<div class="rec-card">
      <div class="rec-head"><h3>${esc((t.date || '').replace(/-/g, '/'))}</h3>
        <span class="acts">
          ${t.signature ? `<button class="btn btn-ghost btn-sm sigView" data-id="${t.id}">簽名</button>` : ''}
          <button class="btn btn-ghost btn-sm editRec" data-id="${t.id}">編輯</button>
          <button class="btn btn-danger btn-sm delRec" data-id="${t.id}">刪除</button>
        </span></div>
      <dl class="kv">
        <dt>補色期限</dt><dd>${esc(t.retouch_terms || '—')}${t.next_retouch_date ? `<div class="hint">下次補色：${esc(t.next_retouch_date)}</div>` : ''}</dd>
        <dt>色乳</dt><dd>${esc(t.pigment_needle || '—')}</dd>
        <dt>針</dt><dd>${esc(t.needle || '—')}</dd>
        <dt>金額</dt><dd>${money(t.amount)}</dd>
        <dt>備註</dt><dd>${esc(t.notes || '—')}</dd>
      </dl>
      <div class="rec-photos">
        <div class="photo-grid">${thumbs}</div>
        <label class="btn btn-ghost btn-sm rec-upload" data-tid="${t.id}">上傳這次的照片（可多張）
          <input type="file" accept="image/*" multiple hidden /></label>
      </div></div>`;
  }).join('');
  $('tab-rec').innerHTML = `
    <div class="pane-head">
      <span class="hint">共 ${c.treatments.length} 筆施作記錄</span>
      <button class="btn btn-sm" id="addRec">新增施作記錄</button>
    </div>
    ${c.treatments.length ? cards : '<div class="empty">尚無施作記錄</div>'}`;
  $('addRec').addEventListener('click', () => recordDialog());
  $('tab-rec').querySelectorAll('.editRec').forEach((b) => b.addEventListener('click', () => recordDialog(current.treatments.find((x) => x.id === b.dataset.id))));
  $('tab-rec').querySelectorAll('.delRec').forEach((b) => b.addEventListener('click', async () => {
    if (!confirm('確定刪除這筆施作記錄？（含此記錄的照片）')) return;
    const ps = current.photos.filter((p) => p.treatment_id === b.dataset.id);
    if (!await removeFiles(ps.map((p) => p.path))) return;
    const { error } = await supabase.from('treatments').delete().eq('id', b.dataset.id);
    if (error) return showToast(error.message, true);
    await loadCurrent(current.id); renderRecords(); await refresh(); showToast('已刪除');
  }));
  $('tab-rec').querySelectorAll('.sigView').forEach((b) => b.addEventListener('click', () => {
    const t = current.treatments.find((x) => x.id === b.dataset.id);
    openDialog('顧客簽名', `<img class="sig-img" src="${esc(t.signature)}" alt="顧客簽名" />`);
  }));
  $('tab-rec').querySelectorAll('.viewPhoto').forEach((img) => img.addEventListener('click', () => viewPhoto(img.dataset.path)));
  $('tab-rec').querySelectorAll('.setProf').forEach((b) => b.addEventListener('click', async () => {
    await supabase.from('photos').update({ is_profile: false }).eq('customer_id', current.id);
    await supabase.from('photos').update({ is_profile: true }).eq('id', b.dataset.id);
    await loadCurrent(current.id); renderRecords(); await refresh();
  }));
  $('tab-rec').querySelectorAll('.delPhoto').forEach((b) => b.addEventListener('click', async () => {
    if (!confirm('刪除這張照片？')) return;
    if (!await removeFiles([b.dataset.path])) return;
    const { error } = await supabase.from('photos').delete().eq('id', b.dataset.id);
    if (error) return showToast('刪除失敗，請再試一次：' + error.message, true);
    const remain = current.photos.filter((x) => x.id !== b.dataset.id);
    if (remain.length && !remain.some((x) => x.is_profile)) {
      await supabase.from('photos').update({ is_profile: true }).eq('id', remain[0].id);
    }
    await loadCurrent(current.id); renderRecords(); await refresh();
  }));
  $('tab-rec').querySelectorAll('.rec-upload').forEach((drop) => {
    drop.querySelector('input').addEventListener('change', (e) => uploadPhotos(e.target.files, drop.dataset.tid));
  });
}

// 不帶 t＝新增；帶 t＝編輯那一筆
function recordDialog(t) {
  const v = t || {};
  const today = new Date().toISOString().slice(0, 10);
  openDialog(t ? '編輯施作記錄' : '新增施作記錄', `
    <label>施作日期</label><input type="date" id="r_date" value="${esc(t ? v.date : today)}" />
    <label>補色期限（方案）</label><input id="r_terms" value="${esc(v.retouch_terms)}" placeholder="例：半年 $2000／一年 $3500" />
    <label>下次建議補色日（選填，用於提醒）</label><input type="date" id="r_next" value="${esc(v.next_retouch_date)}" />
    <div class="inline"><div class="grow"><label>色乳</label><input id="r_pig" value="${esc(v.pigment_needle)}" placeholder="例：黑咖" /></div>
    <div class="grow"><label>針</label><input id="r_needle" value="${esc(v.needle)}" placeholder="例：3收" /></div></div>
    <div class="inline"><div class="grow"><label>金額</label><input type="number" id="r_amt" value="${esc(v.amount)}" placeholder="0" /></div></div>
    <label>備註</label><input id="r_notes" value="${esc(v.notes)}" placeholder="例：Dcard Model、補型、定金 $1000…" />
    <label>${v.signature ? '顧客簽名（已有簽名，重簽才會取代）' : '顧客簽名（選填，顧客在場時可當場簽）'}</label>
    <div class="sig-wrap" id="r_sigwrap"><canvas class="sig-canvas"></canvas>
      <div class="sig-bar"><span>可留空</span><button type="button" class="btn btn-ghost btn-sm" id="r_sigclear">清除</button></div></div>
    <button class="btn btn-block" id="r_save">${t ? '儲存修改' : '儲存記錄'}</button>`);
  const pad = createSignaturePad($('r_sigwrap'));
  $('r_sigclear').addEventListener('click', () => pad.clear());
  $('r_save').addEventListener('click', async () => {
    const rec = {
      date: $('r_date').value || (t ? t.date : today), retouch_terms: $('r_terms').value,
      next_retouch_date: $('r_next').value || null, pigment_needle: $('r_pig').value, needle: $('r_needle').value,
      amount: $('r_amt').value === '' ? null : Number($('r_amt').value), notes: $('r_notes').value,
      signature: pad.toDataURL() || v.signature || null,
    };
    const { error } = t
      ? await supabase.from('treatments').update(rec).eq('id', t.id)
      : await supabase.from('treatments').insert({ customer_id: current.id, ...rec });
    if (error) return showToast('儲存失敗：' + error.message, true);
    closeDialog(); await loadCurrent(current.id); renderRecords(); await refresh(); showToast(t ? '已儲存修改' : '已新增施作記錄');
  });
}

// ---------- 照片上傳（歸屬到某一筆施作記錄） ----------
let uploading = false;
window.addEventListener('beforeunload', (e) => { if (uploading) e.preventDefault(); });
async function uploadPhotos(fileList, treatmentId) {
  const files = [...(fileList || [])];
  if (!files.length) return;
  if (uploading) return showToast('上一批照片還在上傳，請稍等', true);
  uploading = true;
  const cid = current.id; let first = current.photos.length === 0;
  let ok = 0; const bad = [];
  for (const f of files) {
    showToast(`上傳中 ${ok + bad.length + 1}/${files.length}，請先不要關閉`);
    const path = `${cid}/${crypto.randomUUID()}.jpg`;
    try {
      const { full, thumb } = await shrink(f);
      const opt = { contentType: 'image/jpeg', upsert: false, cacheControl: '31536000' };
      for (const [p, blob] of [[path, full], [thumbPath(path), thumb]]) {
        const up = await bucket().upload(p, blob, opt);
        if (up.error) throw up.error;
      }
      const ins = await supabase.from('photos').insert({ customer_id: cid, treatment_id: treatmentId || null, path, type: 'other', is_profile: first });
      if (ins.error) throw ins.error;
      ok++; first = false;
    } catch (err) {
      bad.push(`${f.name}（${err.message}）`);
      await bucket().remove([path, thumbPath(path)]).catch(() => {}); // 不留下沒有記錄的檔案
    }
  }
  uploading = false;
  if ($('appView').style.display === 'none') return; // 登入已失效，畫面上已有提示
  if (current?.id === cid && await loadCurrent(cid)) renderRecords();
  await refresh().catch(() => {});
  if (!bad.length) return showToast(`已上傳 ${ok} 張`);
  openDialog('有照片沒有上傳成功', `<p>成功 ${ok} 張，失敗 ${bad.length} 張。請重新選擇下面這些照片再上傳一次：</p>${bad.map((x) => `<p class="break">${esc(x)}</p>`).join('')}`);
}

// ---------- 顧客備註 ----------
function renderNote() {
  const c = current;
  $('tab-note').innerHTML = `
    <label>顧客備註（只有你看得到，會自動儲存）</label>
    <textarea id="c_note" rows="10" placeholder="例：喜歡的眉型、膚況反應、聊天記事、注意事項…">${esc(c.admin_note || '')}</textarea>
    <div class="pane-head" style="justify-content:flex-start; gap:14px; margin-top:14px">
      <button class="btn btn-sm" id="c_note_save">儲存備註</button>
      <span class="hint" id="c_note_status"></span>
    </div>`;
  const ta = $('c_note');
  const save = async () => {
    const val = ta.value;
    if (val === (current.admin_note || '')) return;
    const { error } = await supabase.from('customers').update({ admin_note: val, updated_at: new Date().toISOString() }).eq('id', current.id);
    if (error) return showToast('備註儲存失敗：' + error.message, true);
    current.admin_note = val;
    $('c_note_status').textContent = '已儲存';
    setTimeout(() => { const s = $('c_note_status'); if (s) s.textContent = ''; }, 2500);
  };
  $('c_note_save').addEventListener('click', save);
  ta.addEventListener('blur', save);
}

// ---------- 照片放大檢視 + 下載 ----------
async function viewPhoto(path) {
  let url = freshUrl(path);
  if (!url) {
    [url] = await sign([path]);
    if (url) state.signed[path] = { url, at: Date.now() };
  }
  if (!url) return showToast('無法載入照片', true);
  const lb = $('lightbox');
  $('lbImg').src = url;
  lb.classList.add('show');
  $('lbSave').onclick = async () => {
    try {
      const res = await fetch(url);
      const blob = await res.blob();
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = path.split('/').pop() || 'photo.jpg';
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    } catch { window.open(url, '_blank'); }
  };
}
(function initLightbox() {
  const lb = $('lightbox');
  const close = () => { lb.classList.remove('show'); $('lbImg').src = ''; };
  $('lbClose').addEventListener('click', close);
  lb.addEventListener('click', (e) => { if (e.target === lb) close(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && lb.classList.contains('show')) close(); });
})();

// ---------- 通用 dialog ----------
const dmask = $('dialogMask');
function openDialog(title, html) { $('dTitle').textContent = title; $('dBody').innerHTML = html; dmask.classList.add('show'); }
function closeDialog() { dmask.classList.remove('show'); }
$('dClose').addEventListener('click', closeDialog);
dmask.addEventListener('click', (e) => { if (e.target === dmask) closeDialog(); });

$('qrBtn').addEventListener('click', async () => {
  const formUrl = new URL('.', location.href).href;
  try {
    const QRCode = (await import('https://esm.sh/qrcode@1.5.4')).default;
    const dataUrl = await QRCode.toDataURL(formUrl, { width: 480, margin: 2, color: { dark: '#3f3732', light: '#ffffff' } });
    openDialog('掃碼填術前確認', `<div class="qr-box"><img src="${dataUrl}" alt="QR" />
      <p class="hint" style="margin-top:12px">讓顧客用手機掃描，即可開啟術前確認表單</p>
      <p class="break hint">${esc(formUrl)}</p></div>`);
  } catch {
    openDialog('掃碼填術前確認', `<div class="qr-box"><p>術前確認表單網址：</p>
      <p class="break">${esc(formUrl)}</p></div>`);
  }
});

// ---------- 備份 ----------
$('backupBtn').addEventListener('click', () => {
  const last = localStorage.getItem('yuu_backup');
  openDialog('備份到這台電腦', `<p>把所有客人資料、施作記錄和照片存成一個檔案。建議每個月用電腦備份一次，檔案裡有客人個資，請不要傳給別人。</p>
    <p class="hint">這台裝置上次備份：${last ? esc(last) : '還沒有備份過'}</p>
    <button class="btn btn-block" id="bk_go">開始備份</button>`);
  $('bk_go').addEventListener('click', async (e) => {
    const btn = e.currentTarget; btn.disabled = true;
    try {
      const r = await makeBackup((t) => { btn.textContent = t; });
      const d = new Date(); const day = [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((x) => String(x).padStart(2, '0')).join('-');
      const a = document.createElement('a');
      a.href = URL.createObjectURL(r.blob); a.download = `YUU備份_${day}.zip`;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 60000);
      if (!r.failed.length) localStorage.setItem('yuu_backup', day);
      $('dBody').innerHTML = `<p>${r.failed.length ? `有 ${r.failed.length} 張照片沒有下載成功，請再備份一次。` : '備份完成，請到「下載項目」確認檔案。'}</p>
        <p class="hint">${r.customers} 位客人、${r.treatments} 筆施作記錄、${r.photos - r.failed.length} 張照片，共 ${(r.blob.size / 1048576).toFixed(1)} MB</p>`;
    } catch (err) { btn.disabled = false; btn.textContent = '再試一次'; showToast('備份失敗：' + err.message, true); }
  });
});

$('pwBtn').addEventListener('click', () => {
  openDialog('修改後台密碼', `<label>新密碼（至少 6 碼）</label><input type="password" id="pw_new" />
    <button class="btn btn-block" id="pw_save">更新密碼</button>`);
  $('pw_save').addEventListener('click', async () => {
    const { error } = await supabase.auth.updateUser({ password: $('pw_new').value });
    if (error) return showToast(error.message, true);
    closeDialog(); showToast('密碼已更新');
  });
});

// ---------- 啟動 ----------
async function refresh() { await fetchAll(); renderStats(); renderGrid(); }
async function boot() { showApp(); await refresh(); refreshBooking().catch(() => {}); }

(async function init() {
  if (!configured) { showLogin(); $('cfgWarn').style.display = ''; return; }
  const { data } = await supabase.auth.getSession();
  if (data.session) boot(); else showLogin();
})();
