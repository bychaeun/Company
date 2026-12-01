// 사진 올리기 공통 준비: 긴 변 2048px JPEG(화질 0.9)로 맞춘다. 모든 화면(메모·스펙·현장·보드·영업)이 같이 쓴다.
// · 이미 2048px 이하의 작은 JPEG는 다시 압축하지 않고 원본 그대로 올린다(화질 손실 없음, 더 빠름).
// · createImageBitmap으로 화면을 멈추지 않고 디코딩하고, 지원되면 고품질 축소(resizeQuality:'high')를 쓴다.
// · 큰 축소는 절반씩 나눠 줄여 계단 현상·뭉개짐을 줄인다.
(function () {
  'use strict';
  const MAX = 2048, QUALITY = 0.9, KEEP_BYTES = 2.5 * 1024 * 1024;
  const toBase64 = (blob) => new Promise((resolve, reject) => { const r = new FileReader(); r.onload = () => resolve(String(r.result).split(',')[1]); r.onerror = reject; r.readAsDataURL(blob); });
  const jpgName = (file, fallback) => (file.name || fallback).replace(/\.[^.]+$/, '') + '.jpg';

  async function decode(file) {
    if (window.createImageBitmap) { try { return await createImageBitmap(file, { imageOrientation: 'from-image' }); } catch {} }
    const url = URL.createObjectURL(file);
    try { const img = new Image(); img.src = url; await img.decode(); return img; } finally { setTimeout(() => URL.revokeObjectURL(url), 0); }
  }
  const sizeOf = (src) => [src.naturalWidth || src.width, src.naturalHeight || src.height];

  async function scaled(file, src, w, h) {
    // 1) 브라우저 고품질 축소(크롬·안드로이드)
    if (window.createImageBitmap) { try { return await createImageBitmap(file, { imageOrientation: 'from-image', resizeWidth: w, resizeHeight: h, resizeQuality: 'high' }); } catch {} }
    // 2) 절반씩 단계 축소
    let cur = src, [cw, ch] = sizeOf(src);
    while (cw / 2 >= w * 1.05) {
      const c = document.createElement('canvas'); c.width = Math.round(cw / 2); c.height = Math.round(ch / 2);
      const x = c.getContext('2d'); x.imageSmoothingQuality = 'high'; x.drawImage(cur, 0, 0, c.width, c.height);
      cur = c; cw = c.width; ch = c.height;
    }
    return cur;
  }

  async function prepare(file, { fallbackName = '사진', maxMB = 25 } = {}) {
    if (!file || !/^image\//.test(file.type) || file.size > maxMB * 1024 * 1024) throw Error(`사진 파일은 장당 ${maxMB}MB까지 올릴 수 있어요.`);
    let src;
    try { src = await decode(file); } catch { throw Error('이 사진 형식은 열 수 없어요. JPG·PNG로 다시 시도해 주세요.'); }
    const [W, H] = sizeOf(src), k = Math.min(1, MAX / Math.max(W, H));
    if (k === 1 && file.type === 'image/jpeg' && file.size <= KEEP_BYTES) { src.close?.(); return { blob: file, payload: { name: jpgName(file, fallbackName), mime: 'image/jpeg', base64: await toBase64(file) } }; }
    const w = Math.max(1, Math.round(W * k)), h = Math.max(1, Math.round(H * k));
    const scaledSrc = k < 1 ? await scaled(file, src, w, h) : src;
    const canvas = document.createElement('canvas'); canvas.width = w; canvas.height = h;
    const ctx = canvas.getContext('2d', { alpha: false }); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h); ctx.imageSmoothingQuality = 'high'; ctx.drawImage(scaledSrc, 0, 0, w, h);
    scaledSrc.close?.(); src.close?.();
    let blob = await new Promise((r) => canvas.toBlob(r, 'image/jpeg', QUALITY));
    if (blob && blob.size > 3.5 * 1024 * 1024) blob = await new Promise((r) => canvas.toBlob(r, 'image/jpeg', 0.8));   // 서버 한도(4MB) 안으로
    if (!blob) throw Error('사진을 처리하지 못했어요.');
    return { blob, payload: { name: jpgName(file, fallbackName), mime: 'image/jpeg', base64: await toBase64(blob) } };
  }
  window.ZIP_PHOTO = { prepare, MAX };
})();
