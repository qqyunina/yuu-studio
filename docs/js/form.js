import { createSignaturePad } from './signature.js';
import { supabase, configured } from './supabaseClient.js';

const form = document.getElementById('form');
const toast = document.getElementById('toast');
const sig = createSignaturePad(document.getElementById('sig'));

form.signedDate.value = new Date().toISOString().slice(0, 10);
document.getElementById('sigClear').addEventListener('click', () => sig.clear());

function showToast(msg, err = false) {
  toast.textContent = msg;
  toast.className = 'toast show' + (err ? ' err' : '');
  setTimeout(() => (toast.className = 'toast'), 3000);
}

function syncChips() {
  document.querySelectorAll('.chip').forEach((chip) => {
    const input = chip.querySelector('input');
    if (input) chip.classList.toggle('on', input.checked);
  });
}

document.querySelectorAll('.chips[data-single]').forEach((group) => group.addEventListener('change', syncChips));

document.querySelectorAll('.chips[data-multi]').forEach((group) => {
  const none = group.dataset.none;
  group.addEventListener('change', (e) => {
    const boxes = [...group.querySelectorAll('input[type=checkbox]')];
    if (e.target.value === none && e.target.checked) {
      boxes.forEach((b) => { if (b.value !== none) b.checked = false; });
    } else if (e.target.checked) {
      boxes.forEach((b) => { if (b.value === none) b.checked = false; });
    }
    if (!boxes.some((b) => b.checked)) {
      const n = boxes.find((b) => b.value === none);
      if (n) n.checked = true;
    }
    syncChips();
    updateConditionals();
  });
});

function updateConditionals() {
  document.querySelectorAll('[data-show-when]').forEach((el) => {
    const [name, cond] = el.dataset.showWhen.split(/[=~]/);
    const isMulti = el.dataset.showWhen.includes('~');
    let show;
    if (isMulti) {
      show = [...form.querySelectorAll(`[name="${name}"]`)].some((i) => i.checked && i.value === cond);
    } else {
      const checked = form.querySelector(`[name="${name}"]:checked`);
      show = checked && checked.value === cond;
    }
    el.style.display = show ? '' : 'none';
  });
  const prev = form.querySelector('[name="prevTattoo"]:checked');
  document.getElementById('prevExtra').style.display = prev && prev.value === '是' ? '' : 'none';
}

form.addEventListener('change', () => { updateConditionals(); syncChips(); });
document.getElementById('consent').addEventListener('change', (e) =>
  e.target.closest('.chip').classList.toggle('on', e.target.checked));
syncChips();
updateConditionals();

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!document.getElementById('consent').checked) return showToast('請勾選「我已詳閱並同意」', true);
  if (sig.isEmpty()) return showToast('請簽名後再送出', true);
  if (!configured) return showToast('系統尚未設定完成，請聯繫工作室', true);

  const g = (n) => (form.querySelector(`[name="${n}"]:checked`) || form[n] || {}).value || '';
  const record = {
    name: form.name.value.trim(),
    birthday: form.birthday.value || null,
    gender: g('gender'),
    contact: form.contact.value,
    phone: form.phone.value,
    source: g('source'),
    source_detail: form.sourceDetail.value,
    prev_tattoo: g('prevTattoo') || '否',
    prev_tattoo_duration: form.prevTattooDuration ? form.prevTattooDuration.value : '',
    prev_tattoo_residue: g('prevTattooResidue') || '否',
    skin_type: g('skinType'),
    recent_treatment: g('recentTreatment') || '否',
    recent_treatment_detail: form.recentTreatmentDetail.value,
    medical_history: [...form.querySelectorAll('[name="medicalHistory"]:checked')].map((i) => i.value),
    medical_other: form.medicalOther.value,
    drug_allergy: g('drugAllergy') || '無',
    drug_allergy_detail: form.drugAllergyDetail.value,
    pregnancy: g('pregnancy') || '否',
    regular_medication: g('regularMedication') || '無',
    regular_medication_detail: form.regularMedicationDetail.value,
    consent_agreed: true,
    signature: sig.toDataURL(),
    signed_date: form.signedDate.value || new Date().toISOString().slice(0, 10),
  };

  const btn = document.getElementById('submitBtn');
  btn.disabled = true;
  btn.textContent = '送出中…';
  const { error } = await supabase.from('customers').insert(record);
  if (error) {
    showToast('送出失敗：' + error.message, true);
    btn.disabled = false;
    btn.textContent = '送出術前確認';
    return;
  }
  document.querySelector('.wrap').innerHTML = `
    <div class="card done-screen">
      <div class="mark">✓</div>
      <h2>已收到您的資料</h2>
      <p class="section-note">感謝您的填寫，我們期待為您服務 ♡<br />YÚU STUDIO</p>
    </div>`;
  window.scrollTo({ top: 0, behavior: 'smooth' });
});
