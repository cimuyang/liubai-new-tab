// 壁纸引擎：预设壁纸、昼夜配对、本机图片写入与清除、零延迟预览切换与自动文字对比度。原图留在 IndexedDB。

import { state, save, local, saveLocal, writeLookCache } from './store.js';
import { clamp, emit, on } from './dom.js';
import { contrast, luminance, rgb } from './color.js';
import { t } from './i18n.js';
import { transaction } from './db.js';

const root = document.documentElement;
const media = matchMedia('(prefers-color-scheme: dark)');
const PRESET_IDS = ['mist', 'dawn', 'sage', 'lilac', 'plain'];
const GRID_W = 32;
const GRID_H = 18;
const INK = luminance(20, 20, 20);

export function getPresets() {
  return [
    ['mist', t('晨雾', 'Mist')],
    ['dawn', t('朝霞', 'Dawn')],
    ['sage', t('青岚', 'Sage')],
    ['lilac', t('暮紫', 'Lilac')],
    ['plain', t('素', 'Plain')],
  ];
}

export function activeImageSlot() {
  return root.dataset.theme === 'dark' && local.imageDark?.preview ? 'imageDark' : 'image';
}

export function activeImage() {
  return local[activeImageSlot()];
}

export const usesImage = () => state.appearance.wallpaper === 'image' && !!activeImage()?.preview;

export async function file(mode, run) {
  return (await transaction('liubai', 'files', mode, run)).result;
}
const getBlob = (meta) => file('readonly', (store) => store.get(meta?.key || 'wallpaper')).catch(() => null);

let imageUrl;
let imageLoad;
let loadedKey = null;
let imageRevision = 0;

/** 0ms 瞬时切换预览图（供必应壁纸点选后、高清图解码前立即呈现，彻底消除延迟感）。 */
export function previewWallpaper(url) {
  if (!url) return;
  const wall = document.getElementById('wall');
  const el = document.getElementById('wall-img');
  imageRevision++;
  if (imageUrl) URL.revokeObjectURL(imageUrl);
  imageUrl = imageLoad = loadedKey = null;
  wall.classList.remove('hd');
  el.classList.remove('on');
  el.style.removeProperty('background-image');
  root.dataset.wall = 'image';
  root.style.setProperty('--wall-preview', `url("${url}")`);
  root.style.setProperty('--dim', state.appearance.dim);
  root.style.setProperty('--blur', `${state.appearance.blur}px`);
}

function showImage(reload, directBlob = null) {
  const wall = document.getElementById('wall');
  const el = document.getElementById('wall-img');
  const photo = activeImage();
  const wantKey = usesImage() ? (photo.key || 'wallpaper') : null;

  if (reload || (wantKey !== loadedKey && imageUrl)) {
    imageRevision++;
    if (imageUrl) URL.revokeObjectURL(imageUrl);
    imageUrl = imageLoad = loadedKey = null;
    wall.classList.remove('hd');
    el.classList.remove('on');
    el.style.removeProperty('background-image');
  }
  if (!wantKey) {
    wall.classList.remove('hd');
    el.classList.remove('on');
    return;
  }
  if (imageUrl && loadedKey === wantKey) {
    el.classList.add('on');
    wall.classList.add('hd');
    return;
  }
  if (imageLoad && loadedKey === wantKey) return;

  const revision = ++imageRevision;
  loadedKey = wantKey;
  imageLoad = (async () => {
    const blob = directBlob || await getBlob(photo);
    if (!blob || revision !== imageRevision) return;
    const url = URL.createObjectURL(blob);
    const image = new Image();
    image.src = url;
    try {
      await image.decode();
      if (revision !== imageRevision || !usesImage()) { URL.revokeObjectURL(url); return; }
      imageUrl = url;
      el.style.backgroundImage = `url("${url}")`;
      el.classList.add('on');
      wall.classList.add('hd');
    } catch {
      URL.revokeObjectURL(url);
    }
  })().finally(() => { if (revision === imageRevision) imageLoad = null; });
}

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
  for (let i = 0; i < data.length; i += 4) binary += String.fromCharCode(data[i], data[i + 1], data[i + 2]);
  return btoa(binary);
}

let sampledImage;
let gridCanvas;
function sourceGrid(photo) {
  if (sampledImage === photo) return gridCanvas;
  sampledImage = photo;
  gridCanvas = null;
  let bytes = '';
  try { bytes = photo?.rgb ? atob(photo.rgb) : ''; } catch { return null; }
  if (bytes.length !== GRID_W * GRID_H * 3) return null;

  const canvas = document.createElement('canvas');
  canvas.width = GRID_W;
  canvas.height = GRID_H;
  const ctx = canvas.getContext('2d');
  const pixels = ctx.createImageData(GRID_W, GRID_H);
  for (let i = 0; i < GRID_W * GRID_H; i++) {
    for (let c = 0; c < 3; c++) pixels.data[4 * i + c] = bytes.charCodeAt(3 * i + c);
    pixels.data[4 * i + 3] = 255;
  }
  ctx.putImageData(pixels, 0, 0);
  return gridCanvas = canvas;
}

function inkScores() {
  const photo = activeImage();
  const source = sourceGrid(photo);
  if (!source || !innerWidth || !innerHeight) return null;
  const { blur, dim } = state.appearance;
  const scale = 160 / Math.max(innerWidth, innerHeight);
  const pad = Math.ceil(blur * 2 * scale);
  const w = Math.max(1, Math.round(innerWidth * scale));
  const h = Math.max(1, Math.round(innerHeight * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w + 2 * pad;
  canvas.height = h + 2 * pad;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  const ratio = photo.ratio;
  if (!(ratio > 0)) return null;
  const dw = Math.max(canvas.width, canvas.height * ratio);
  const dh = dw / ratio;
  if (blur) ctx.filter = `blur(${blur * scale}px)`;
  ctx.drawImage(source, (canvas.width - dw) / 2, (canvas.height - dh) / 2, dw, dh);
  ctx.filter = 'none';
  const { data } = ctx.getImageData(pad, pad, w, h);
  const samples = [];
  for (const id of ['clock', 'date', 'weather', 'links', 'note', 'tabs']) {
    const block = state.layout[id];
    if (!block?.visible) continue;
    if (id === 'links' && !block.labels) continue;
    if (id === 'note' && block.surface === 'glass') continue;
    if (id === 'tabs' && block.surface !== 'plain') continue;
    const topAnchored = id === 'links' || id === 'note';
    const wide = id === 'links' ? Math.min(.38, .036 * block.columns * block.scale)
      : id === 'note' ? Math.min(.35, .01 * block.width)
      : id === 'clock' ? .12 * block.scale : .09 * block.scale;
    const above = topAnchored ? 0 : .045 * block.scale;
    const below = id === 'links' ? .24 * block.scale
      : id === 'note' ? (block.height > 0 ? Math.min(.3, .018 * block.height) : .08) : above;
    for (let row = 0; row < 7; row++) {
      for (let col = 0; col < 13; col++) {
        const x = clamp(Math.round((block.x + wide * (col / 6 - 1)) * w), 0, w - 1);
        const y = clamp(Math.round((block.y - above + (above + below) * row / 6) * h), 0, h - 1);
        const i = (y * w + x) * 4;
        samples.push(luminance(data[i], data[i + 1], data[i + 2], 1 - dim));
      }
    }
  }
  if (!samples.length) return null;
  samples.sort((a, b) => a - b);
  return {
    light: Math.log(contrast(1, samples[Math.floor((samples.length - 1) * .85)])),
    dark: Math.log(contrast(INK, samples[Math.floor((samples.length - 1) * .15)])),
  };
}

let inkFrame;
let previousImage;
let previousTone;
export function scheduleInk() {
  if (!state || inkFrame) return;
  inkFrame = requestAnimationFrame(() => {
    inkFrame = 0;
    const a = state.appearance;
    const theme = root.dataset.theme || 'light';
    const fallback = theme === 'dark' ? 'light' : 'dark';
    let tone = a.ink === 'auto' ? fallback : a.ink;
    const photo = activeImage();
    if (a.ink === 'auto' && usesImage()) {
      let scores;
      try { scores = inkScores(); } catch { /* 采样失败时回退界面主题 */ }
      if (scores) {
        const diff = scores.light - scores.dark;
        tone = previousImage === photo && Math.abs(diff) < .12
          ? previousTone : diff >= 0 ? 'light' : 'dark';
      }
      previousImage = photo;
      previousTone = tone;
    } else {
      previousImage = null;
    }
    const ink = tone === 'custom' ? a.inkColor : tone === 'light' ? '#ffffff' : '#141414';
    const lightShadow = a.inkShadow ? '0 1px 2px #0008, 0 0 8px #0003' : 'none';
    const darkShadow = a.inkShadow ? '0 1px 2px #fff7, 0 0 8px #fff3' : 'none';
    const shadow = luminance(...rgb(ink)) > .32 ? lightShadow : darkShadow;
    root.style.setProperty('--page-ink', ink);
    root.style.setProperty('--ink-shadow', shadow);
    writeLookCache({ [theme]: { ink, shadow } });
  });
}

export function applyAppearance(reload = false, { fast = false, blob = null } = {}) {
  const a = state.appearance;
  root.dataset.theme = a.theme === 'auto' ? (media.matches ? 'dark' : 'light') : a.theme;
  const photo = activeImage();
  const image = a.wallpaper === 'image' && !!photo?.preview;
  root.dataset.wall = image ? 'image' : PRESET_IDS.includes(a.wallpaper) ? a.wallpaper : 'mist';
  if (image) root.style.setProperty('--wall-preview', `url("${photo.preview}")`);
  else root.style.removeProperty('--wall-preview');
  root.style.setProperty('--dim', image ? a.dim : 0);
  root.style.setProperty('--blur', `${image ? a.blur : 0}px`);
  if (!fast) {
    showImage(reload, blob);
    emit('tone');
  } else if (a.ink === 'custom') {
    root.style.setProperty('--page-ink', a.inkColor);
  }
}

/** 设为壁纸：保存原图至 IndexedDB，仅当写入槽位为当前活动槽位时直传内存 Blob 零延迟解码。 */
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
    const meta = { key, previewVersion: 2, preview, rgb: imageGrid(img), ratio: img.width / img.height, credit };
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
      // 仅当新写入的槽位就是当前活动槽位时直传内存 Blob，防止浅色模式下设置深色配图误盖画面
      const isCurrentSlot = slot === activeImageSlot();
      applyAppearance(isCurrentSlot, isCurrentSlot ? { blob } : {});
      if (previous && previous !== otherKey) {
        await file('readwrite', (store) => store.delete(previous)).catch(() => {});
      }
      return true;
    };
    return await (navigator.locks ? navigator.locks.request('liubai-wallpaper', work) : work())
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
  if (compact && saved.previewVersion === 2) return;
  const blob = await getBlob(saved);
  if (!blob || local[slot] !== saved) return;
  if (!saved.preview || saved.previewVersion !== 2) {
    if (local[slot] === saved) await setImage(blob, saved.credit || '', () => local[slot] === saved, slot, { keepWallpaper: true });
    return;
  }
  const img = await createImageBitmap(blob);
  try {
    if (local[slot] !== saved) return;
    local[slot] = {
      key: saved.key || 'wallpaper',
      previewVersion: 2,
      preview: saved.preview,
      ratio: img.width / img.height,
      credit: saved.credit || '',
      rgb: imageGrid(img),
    };
    saveLocal(slot);
    if (state.appearance.wallpaper === 'image') emit('tone');
  } finally {
    img.close();
  }
}

export function initAppearance() {
  applyAppearance();
  media.addEventListener('change', () => applyAppearance());
  on('wallpaper-file', () => applyAppearance(true));
  const upgrade = () => {
    if (state.appearance.wallpaper !== 'image') return;
    Promise.all([upgradeSlot('image'), upgradeSlot('imageDark')]).catch(() => {});
  };
  if (window.requestIdleCallback) requestIdleCallback(upgrade, { timeout: 1500 });
  else setTimeout(upgrade, 100);
}
