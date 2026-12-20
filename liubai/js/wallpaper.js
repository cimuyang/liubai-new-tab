// 壁纸首屏渲染引擎：预设壁纸、真 <img> 双缓冲零闪切换、主色兜底与缓存命中跳过像素回读。
// 写入、压缩、清除与升级逻辑抽离至 wallpaper-store.js 按需加载。

import { state, local, writeLookCache } from './store.js';
import { clamp, emit, on } from './dom.js';
import { contrast, luminance, rgb } from './color.js';
import { t } from './i18n.js';
import { transaction } from './db.js';

const root = document.documentElement;
const media = matchMedia('(prefers-color-scheme: dark)');
const PRESET_IDS = ['mist', 'dawn', 'sage', 'lilac', 'plain'];
export const GRID_W = 32;
export const GRID_H = 18;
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
export const getBlob = (meta) => file('readonly', (store) => store.get(meta?.key || 'wallpaper')).catch(() => null);

let imageUrl = null;
let imageLoad = null;
let loadedKey = null;
let imageRevision = 0;

function clearHdLayer() {
  const wall = document.getElementById('wall');
  const el = document.getElementById('wall-img');
  if (imageUrl) URL.revokeObjectURL(imageUrl);
  imageUrl = imageLoad = loadedKey = null;
  wall.classList.remove('hd');
  if (el) {
    el.classList.remove('on');
    el.removeAttribute('src');
  }
}

/** 0ms 瞬时切换预览图（供必应壁纸点选后、高清图解码前立即呈现）。 */
export function previewWallpaper(url) {
  if (!url) return;
  imageRevision++;
  clearHdLayer();
  root.dataset.wall = 'image';
  root.dataset.blur = state.appearance.blur > 0 ? '1' : '0';
  root.style.setProperty('--wall-preview', `url("${url}")`);
  root.style.setProperty('--dim', state.appearance.dim);
  root.style.setProperty('--blur', `${state.appearance.blur}px`);
}

/** 真 <img> 双缓冲零闪切换：新图就绪后再原子接管，且延后双帧确认合成后才隐藏 preview。 */
function showImage(reload, directBlob = null) {
  const wall = document.getElementById('wall');
  const photo = activeImage();
  const wantKey = usesImage() ? (photo.key || 'wallpaper') : null;

  if (!wantKey) {
    imageRevision++;
    clearHdLayer();
    return;
  }
  if (!reload && imageUrl && loadedKey === wantKey) {
    const cur = document.getElementById('wall-img');
    cur?.classList.add('on');
    wall.classList.add('hd');
    return;
  }
  if (!reload && imageLoad && loadedKey === wantKey) return;

  const revision = ++imageRevision;
  loadedKey = wantKey;
  imageLoad = (async () => {
    const blob = directBlob || await getBlob(photo);
    if (!blob || revision !== imageRevision) return;
    const url = URL.createObjectURL(blob);
    const nextImg = document.createElement('img');
    nextImg.alt = '';
    nextImg.decoding = 'async';
    nextImg.src = url;
    try {
      await nextImg.decode();
      if (revision !== imageRevision || !usesImage()) { URL.revokeObjectURL(url); return; }
      const oldImg = document.getElementById('wall-img');
      const oldUrl = imageUrl;
      imageUrl = url;
      nextImg.id = 'wall-img';
      nextImg.className = 'on';
      if (oldImg) {
        oldImg.removeAttribute('id');
        oldImg.after(nextImg);
      } else {
        wall.append(nextImg);
      }
      // 等浏览器完成双帧合成后再移除旧层与隐藏预览层，100% 杜绝 1 帧穿帮闪黑
      requestAnimationFrame(() => requestAnimationFrame(() => {
        if (oldImg && oldImg.isConnected) oldImg.remove();
        if (oldUrl) URL.revokeObjectURL(oldUrl);
        if (revision === imageRevision && usesImage()) wall.classList.add('hd');
      }));
    } catch {
      URL.revokeObjectURL(url);
    }
  })().finally(() => { if (revision === imageRevision) imageLoad = null; });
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

function avgFromRgb(photo) {
  if (photo?.avg) return photo.avg;
  let bytes = '';
  try { bytes = photo?.rgb ? atob(photo.rgb) : ''; } catch { return ''; }
  if (bytes.length !== GRID_W * GRID_H * 3) return '';
  let r = 0; let g = 0; let b = 0;
  const n = GRID_W * GRID_H;
  for (let i = 0; i < n; i++) {
    r += bytes.charCodeAt(3 * i);
    g += bytes.charCodeAt(3 * i + 1);
    b += bytes.charCodeAt(3 * i + 2);
  }
  const hex = (v) => Math.round(v / n).toString(16).padStart(2, '0');
  return `#${hex(r)}${hex(g)}${hex(b)}`;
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

function inkFingerprint() {
  const a = state.appearance;
  const photo = usesImage() ? activeImage() : null;
  const theme = root.dataset.theme || 'light';
  const layoutKey = ['clock', 'date', 'weather', 'links', 'note', 'tabs']
    .map((id) => {
      const b = state.layout[id];
      return b?.visible ? `${id}:${Math.round(b.x * 50)},${Math.round(b.y * 50)},${Math.round((b.scale || 1) * 10)}` : '';
    }).join(';');
  return `${theme}|${a.ink}|${a.inkColor}|${a.inkShadow}|${a.dim}|${a.blur}|${photo?.key || ''}|${layoutKey}`;
}

let inkFrame = 0;
let inkDebounce = 0;
let previousImage;
let previousTone;
let lastInkSig = '';

function computeInk() {
  const a = state.appearance;
  const theme = root.dataset.theme || 'light';
  const sig = inkFingerprint();
  if (sig === lastInkSig) return;
  // 若 boot.js 已恢复了完全一致指纹的字色缓存，首帧直接信任，跳过 Canvas 回读
  const bootInk = window.__LIUBAI_BOOT__?.inkApplied;
  if (bootInk && bootInk.sig === sig && !lastInkSig) {
    lastInkSig = sig;
    return;
  }
  lastInkSig = sig;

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
  writeLookCache({ [theme]: { ink, shadow, sig } });
}

export function scheduleInk(debounced = false) {
  if (!state) return;
  if (debounced) {
    clearTimeout(inkDebounce);
    inkDebounce = setTimeout(() => scheduleInk(false), 150);
    return;
  }
  if (inkFrame) return;
  inkFrame = requestAnimationFrame(() => {
    inkFrame = 0;
    computeInk();
  });
}

export function applyAppearance(reload = false, { fast = false, blob = null } = {}) {
  const a = state.appearance;
  root.dataset.theme = a.theme === 'auto' ? (media.matches ? 'dark' : 'light') : a.theme;
  const photo = activeImage();
  const image = a.wallpaper === 'image' && !!photo?.preview;
  const blur = image && a.blur > 0 ? a.blur : 0;
  root.dataset.wall = image ? 'image' : PRESET_IDS.includes(a.wallpaper) ? a.wallpaper : 'mist';
  root.dataset.blur = blur > 0 ? '1' : '0';
  if (image) {
    const avg = avgFromRgb(photo);
    if (avg) root.style.setProperty('--wall-fallback', avg);
    root.style.setProperty('--wall-preview', `url("${photo.preview}")`);
  } else {
    root.style.removeProperty('--wall-preview');
    root.style.removeProperty('--wall-fallback');
  }
  root.style.setProperty('--dim', image ? a.dim : 0);
  root.style.setProperty('--blur', `${blur}px`);
  if (!fast) {
    showImage(reload, blob);
    emit('tone');
  } else if (a.ink === 'custom') {
    root.style.setProperty('--page-ink', a.inkColor);
  }
}

// 写入 / 清除 / 网格编码按需懒加载，保持首屏极轻
export async function setImage(...args) {
  return (await import('./wallpaper-store.js')).setImage(...args);
}
export async function clearImage(...args) {
  return (await import('./wallpaper-store.js')).clearImage(...args);
}
export async function clearDarkImage() {
  return (await import('./wallpaper-store.js')).clearDarkImage();
}

export function initAppearance() {
  applyAppearance();
  media.addEventListener('change', () => applyAppearance());
  on('wallpaper-file', () => applyAppearance(true));
  const upgrade = () => {
    if (state.appearance.wallpaper !== 'image') return;
    import('./wallpaper-store.js').then((m) => m.upgradeWallpapers()).catch(() => {});
  };
  if (window.requestIdleCallback) requestIdleCallback(upgrade, { timeout: 1500 });
  else setTimeout(upgrade, 100);
}
