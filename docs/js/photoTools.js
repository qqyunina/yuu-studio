// 照片上傳前先縮小：大圖供放大檢視，小圖供名單與記錄顯示
// 重新輸出成 JPEG 也會一併去掉照片裡的 GPS 位置
const FULL = 2048; const THUMB = 480;

export const thumbPath = (path) => path.replace(/\.[^./]+$/, '') + '_t.jpg';

// 用 onload 而不是 decode()：後者在切到別的 App 時會停住
function load(blob) {
  const url = URL.createObjectURL(blob);
  return new Promise((ok, no) => {
    const img = new Image();
    img.onload = () => ok({ img, done: () => URL.revokeObjectURL(url) });
    img.onerror = () => { URL.revokeObjectURL(url); no(new Error('這個檔案無法讀取，請改用 JPG 或 PNG 照片')); };
    img.src = url;
  });
}

async function draw(img, max, quality) {
  const w = img.naturalWidth; const h = img.naturalHeight;
  if (!w || !h) throw new Error('這個檔案不是照片');
  const k = Math.min(1, max / Math.max(w, h));
  const cv = document.createElement('canvas');
  cv.width = Math.max(1, Math.round(w * k)); cv.height = Math.max(1, Math.round(h * k));
  const g = cv.getContext('2d');
  g.fillStyle = '#fff'; g.fillRect(0, 0, cv.width, cv.height);
  g.imageSmoothingQuality = 'high';
  g.drawImage(img, 0, 0, cv.width, cv.height);
  const out = await new Promise((ok) => cv.toBlob(ok, 'image/jpeg', quality));
  cv.width = cv.height = 0; // 手機記憶體有限，用完馬上釋放
  if (!out || !out.size) throw new Error('照片處理失敗，請再試一次');
  return out;
}

export async function shrink(file) {
  const { img, done } = await load(file);
  try { return { full: await draw(img, FULL, 0.86), thumb: await draw(img, THUMB, 0.8) }; } finally { done(); }
}
