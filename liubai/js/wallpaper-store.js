// 壁纸存储与处理（按需懒加载）：压缩原图、生成预览与主色兜底、写入/清除 IndexedDB、旧版元数据升级。

import { state, save, local, saveLocal } from './store.js';
import { emit, locked } from './dom.js';
import { t } from './i18n.js';
import { GRID_W, GRID_H, activeImageSlot, applyAppearance, file, getBlob } from './wallpaper.js';

export function imageGrid(img) {
  const canvas = document.createElement('canvas');
  canvas.width = GRID_W;
  canvas.height = GRID_H;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, GRID_W, GRID_H);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, GRID_W, GRID_H);
  const { data } = ctx.getImageData(0, 0, GRID_W, GRID_H);
  let binary = '';
  let r = 0; let g = 0; let b = 0;
  const n = GRID_W * GRID_H;
  for (let i = 0; i < data.length; i += 4) {
    r += data[i]; g += data[i + 1]; b += data[i + 2];
    binary += String.fromCharCode(data[i], data[i + 1], data[i + 2]);
  }
  const hex = (v) => Math.round(v / n).toString(16).padStart(2, '0');
  return { rgb: btoa(binary), avg: `#${hex(r)}${hex(g)}${hex(b)}` };
}

/** 设为壁纸：保存原图至 IndexedDB，仅当写入槽位为当前活动槽位时直传内存 Blob 零闪接管。 */
export async function setImage(blob, credit = '', valid = () => true, slot = 'image', { keepWallpaper = false } = {}) {
  const img = await createImageBitmap(blob).catch(() => {
    throw new Error(t('无法解码这张图片，请选择其他图片', 'Unable to decode this image. Please choose another.'));
  });
  try {
    const draw = (width, height) => {
      const canvas = new OffscreenCanvas(Math.max(1, Math.round(width)), Math.max(1, Math.round(height)));
      const ctx = canvas.getContext('2d');
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      return canvas;
    };
    const scale = Math.max(screen.width / img.width, screen.height / img.height) * devicePixelRatio;
    if (scale < 1) blob = await draw(img.width * scale, img.height * scale).convertToBlob({ type: 'image/jpeg', quality: .9 });
    const previewScale = Math.min(1, 640 / img.width, 960 / img.height);
    const small = await draw(img.width * previewScale, img.height * previewScale).convertToBlob({ type: 'image/jpeg', quality: .6 });
    const preview = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(small);
    });
    const key = `wallpaper-${slot}-${crypto.randomUUID()}`;
    const { rgb, avg } = imageGrid(img);
    const meta = { key, previewVersion: 2, preview, rgb, avg, ratio: img.width / img.height, credit };
    const work = async () => {
      if (!valid()) return false;
      const previous = local[slot]?.key || (slot === 'image' ? 'wallpaper' : null);
      const otherKey = local[slot === 'image' ? 'imageDark' : 'image']?.key;
      await file('readwrite', (store) => store.put(blob, key));
      try {
        if (!valid()) return false;
        localStorage.setItem('liubai-device-' + slot, JSON.stringify(meta));
        local[slot] = meta;
      } finally {
        if (local[slot] !== meta) await file('readwrite', (store) => store.delete(key)).catch(() => {});
      }
      if (!keepWallpaper) {
        state.appearance.wallpaper = 'image';
        save(true);
      }
      const isCurrentSlot = slot === activeImageSlot();
      applyAppearance(isCurrentSlot, isCurrentSlot ? { blob } : {});
      if (previous && previous !== otherKey) {
        await file('readwrite', (store) => store.delete(previous)).catch(() => {});
      }
      return true;
    };
    return await locked('liubai-wallpaper', work)
      .catch(() => { throw new Error(t('无法保存壁纸，请检查本机存储空间后重试', 'Could not save wallpaper. Check available disk space.')); });
  } finally {
    img.close();
  }
}

/** 清除指定槽位壁纸并释放 IndexedDB 原图占用。 */
export async function clearImage(slot = 'image') {
  const previous = local[slot]?.key;
  const otherKey = local[slot === 'image' ? 'imageDark' : 'image']?.key;
  local[slot] = null;
  saveLocal(slot);
  if (previous && previous !== otherKey) {
    await file('readwrite', (store) => store.delete(previous)).catch(() => {});
  }
  if (slot === 'image' && !local.imageDark && state.appearance.wallpaper === 'image') {
    state.appearance.wallpaper = 'mist';
    save(true);
  }
  applyAppearance(true);
}

export const clearDarkImage = () => clearImage('imageDark');

async function upgradeSlot(slot) {
  const saved = local[slot];
  if (!saved) return;
  let compact = false;
  try { compact = !!saved.rgb && atob(saved.rgb).length === GRID_W * GRID_H * 3; } catch { compact = false; }
  if (compact && saved.previewVersion === 2 && saved.avg) return;
  const blob = await getBlob(saved);
  if (!blob || local[slot] !== saved) return;
  if (!saved.preview || saved.previewVersion !== 2) {
    if (local[slot] === saved) await setImage(blob, saved.credit || '', () => local[slot] === saved, slot, { keepWallpaper: true });
    return;
  }
  const img = await createImageBitmap(blob);
  try {
    if (local[slot] !== saved) return;
    const { rgb, avg } = imageGrid(img);
    local[slot] = {
      key: saved.key || 'wallpaper',
      previewVersion: 2,
      preview: saved.preview,
      ratio: img.width / img.height,
      credit: saved.credit || '',
      rgb,
      avg,
    };
    saveLocal(slot);
    if (state.appearance.wallpaper === 'image') emit('tone');
  } finally {
    img.close();
  }
}

export function upgradeWallpapers() {
  return Promise.all([upgradeSlot('image'), upgradeSlot('imageDark')]);
}
