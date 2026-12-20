// 自动图标：首屏 0ms 同步读取 localStorage 紧凑快照，IndexedDB 后台静默补全，杜绝冷启动字母块闪变。

import { emit, h, mount, hostOf, initials, shortText } from './dom.js';
import { rgb, textColor } from './color.js';
import { isMultiLink, linkUrls } from './store.js';
import { transaction } from './db.js';

let iconImageMod = null;
const loadDescribeIcon = async () => (iconImageMod ||= await import('./icon-image.js')).describeIcon;

const FRESH = 14 * 86_400_000;
const RETRY = 60_000;
const MAX_ENTRIES = 512;
const SNAP_KEY = 'liubai-device-iconSnap';
const SNAP_MAX_BYTES = 450_000;
const SNAP_ITEM_LIMIT = 14_000;
const SNAP_EDGE = 96;
const STARTUP_GUARD_MS = 4000;

const bootT0 = window.__LIUBAI_BOOT__?.t0 ?? performance.now();
const cache = new Map();
const defaultIcons = new Map();
const pending = new Map();
const queue = [];
const channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel('liubai-icons') : null;
let running = 0;
let writes = 0;
let lastSnapSerialized = '';

// 模块加载瞬间同步注入首屏图标快照：即使冷启动 IndexedDB 需要 200ms，首帧也能 0ms 直接命中真图标
const bootSnap = window.__LIUBAI_BOOT__?.iconSnap;
if (bootSnap && typeof bootSnap === 'object') {
  for (const [key, entry] of Object.entries(bootSnap)) {
    if (entry && typeof entry.data === 'string' && entry.data.startsWith('data:image/')) {
      cache.set(key, { ...entry, snap: true, t: 0, requested: 0 });
    }
  }
}

const db = (mode, run) => transaction('liubai-icons', 'icons', mode, run, 't');

export function iconKey(value) {
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return '';
    url.hash = url.username = url.password = '';
    return url.href;
  } catch { return ''; }
}

export function automaticIcon(url) {
  const hit = cache.get(iconKey(url));
  return hit?.data ? hit : null;
}

export function hasAllCached(links) {
  const keys = collectKeys(links);
  return keys.every((key) => !!cache.get(key)?.data);
}

export const PRESET_COLORS = ['#3960a1', '#296c60', '#8b4a72', '#76512c', '#494d8c', '#3c647e', '#5a6351', '#6e5058'];

function fallbackColor(url, name) {
  const label = hostOf(url) || name || '?';
  let value = 0;
  for (const char of label) value = (value * 31 + char.codePointAt(0)) >>> 0;
  return PRESET_COLORS[value % PRESET_COLORS.length];
}

function miniCell(entry) {
  const cell = h('span', { class: 'stack-cell' });
  const hit = automaticIcon(entry.url);
  const showLetter = () => {
    const bg = fallbackColor(entry.url, entry.name);
    cell.classList.add('is-letter');
    cell.style.setProperty('--cell-bg', bg);
    cell.style.setProperty('--cell-fg', textColor(...rgb(bg)));
    mount(cell, h('span', { text: initials(entry.name, entry.url) }));
  };
  if (hit?.data) {
    const img = h('img', { src: hit.data, alt: '' });
    if (hit.fullBleed) cell.classList.add('full-bleed');
    cell.style.setProperty('--cell-bg', `rgb(${hit.fill})`);
    img.addEventListener('error', showLetter, { once: true });
    cell.append(img);
  } else {
    showLetter();
  }
  return cell;
}

export function iconNode(link, cls = 'tile-icon', overrideHit = null) {
  const box = h('span', { class: cls, 'aria-hidden': 'true' });
  const image = link.icon?.startsWith('data:image/') ? link.icon : '';

  if (isMultiLink(link) && !link.icon && !overrideHit) {
    box.classList.add('stack-collage');
    if (link.iconBg) {
      box.classList.add('custom-bg');
      box.style.setProperty('--fill', link.iconBg);
    }
    const items = link.urls.slice(0, 4);
    box.append(h('span', { class: `stack-grid count-${items.length}` }, items.map(miniCell)));
    return box;
  }

  const hit = !link.icon ? (overrideHit || automaticIcon(link.url)) : null;
  const text = shortText(link.iconText) || initials(link.name, link.url);

  function showText() {
    const background = link.iconBg || fallbackColor(link.url, link.name);
    box.classList.remove('tint');
    box.classList.add('text-tile');
    box.classList.toggle('custom-bg', !!link.iconBg);
    box.style.setProperty('--fill', background);
    box.style.setProperty('--on-fill', textColor(...rgb(background)));
    if (link.iconFg) box.style.setProperty('--text-ink', link.iconFg);
    if (shortText(text, 1) !== text) box.classList.add(shortText(text, 2) === text ? 'two-chars' : 'short-word');
    mount(box, h('span', { class: 'letter', text }));
  }

  if (image || hit?.data) {
    const img = h('img', { src: image || hit.data, alt: '' });
    if (image) {
      img.className = link.iconFit === 'contain' ? 'contained' : 'full';
      if (link.iconFill) {
        box.classList.add('image-fill');
        box.style.setProperty('--fill', link.iconFill);
      }
    } else {
      box.classList.add('tint');
      box.style.setProperty('--tint', hit.tint);
      box.style.setProperty('--fill', `rgb(${hit.fill})`);
      box.style.setProperty('--native', hit.size);
      box.classList.toggle('full-bleed', !!hit.fullBleed);
    }
    if (link.iconBg) {
      box.classList.add('custom-bg');
      box.style.setProperty('--fill', link.iconBg);
    }
    img.addEventListener('error', showText, { once: true });
    box.append(img);
  } else {
    showText();
  }
  return box;
}

function remember(key, hit, { fromCache = false, explicit = false } = {}) {
  const prev = cache.get(key);
  const hadImage = !!prev?.data;
  const nextHasImage = !!hit?.data;
  cache.delete(key);
  cache.set(key, hit);
  if (cache.size > MAX_ENTRIES) cache.delete(cache.keys().next().value);

  if (!nextHasImage) return;
  if (!hadImage) {
    emit('icon', key);
    return;
  }
  if (prev.data === hit.data) return;
  // 快照已被 IndexedDB 完整记录静默接管，画面已清晰，绝不触发 DOM 替换造成闪烁
  if (fromCache && prev.snap) return;
  // 启动后短时间内，已有图像的格子仅在清晰度跨越式提升或用户主动查找时才替换
  if (!explicit && performance.now() - bootT0 < STARTUP_GUARD_MS) {
    const prevSize = prev.size || 0;
    const nextSize = hit.size || 0;
    if (nextSize < Math.max(64, prevSize * 2)) return;
  }
  emit('icon', key);
}

async function readCache(keys) {
  if (!keys.length) return;
  const reads = await db('readonly', (store) => keys.map((key) => store.get(key))).catch(() => null);
  keys.forEach((key, i) => {
    const hit = reads?.[i]?.result;
    const cur = cache.get(key);
    if (hit && (!cur || cur.snap)) remember(key, hit, { fromCache: true });
  });
}

channel?.addEventListener('message', async ({ data: key }) => {
  if (typeof key !== 'string') return;
  const request = await db('readonly', (store) => store.get(key)).catch(() => null);
  if (request?.result) remember(key, request.result);
});

function prune() {
  return db('readwrite', (store) => {
    let seen = 0;
    const cursor = store.index('t').openCursor(null, 'prev');
    cursor.onsuccess = () => {
      if (!cursor.result) return;
      if (++seen > MAX_ENTRIES) cursor.result.delete();
      cursor.result.continue();
    };
  }).catch(() => {});
}

function collectKeys(links) {
  const keys = [];
  for (const link of links) {
    if (!link || link.icon) continue;
    for (const entry of linkUrls(link)) {
      const k = iconKey(entry.url);
      if (k) keys.push(k);
    }
  }
  return [...new Set(keys)];
}

export function iconQuality(icon) {
  if (!icon?.data) return 0;
  return icon.size + (icon.vector ? 64 : 0) + (icon.source === 'site' ? 4 : 0);
}

function bestOf(old, candidate, replace) {
  if (!old?.data) return candidate;
  if (!candidate?.data) return old;
  return (replace && candidate.size >= old.size || iconQuality(candidate) > iconQuality(old)) ? candidate : old;
}

async function keep(key, icon, source, requested, replace = false) {
  const t = Date.now();
  const candidate = icon ? { ...icon, source } : null;
  const record = (old) => ({ ...bestOf(old, candidate, replace), t, requested: Math.max(old?.requested || 0, requested) });
  let result = record(cache.get(key));
  const explicit = source === 'site' || replace;
  try {
    await db('readwrite', (store) => {
      const request = store.get(key);
      request.onsuccess = () => {
        result = record(request.result || cache.get(key));
        store.put(result, key);
      };
    });
    remember(key, result, { explicit });
    channel?.postMessage(key);
    if (++writes % 24 === 1) prune();
    return { cached: !!result.data, saved: true, used: result.data === icon?.data };
  } catch {
    remember(key, result, { explicit });
    return { cached: !!result.data, saved: false, used: result.data === icon?.data };
  }
}

export const useSiteIcon = (url, icon) => keep(iconKey(url), icon, 'site', 0, true);

async function shrinkForSnap(dataUrl) {
  if (dataUrl.length <= SNAP_ITEM_LIMIT) return dataUrl;
  try {
    const img = new Image();
    img.src = dataUrl;
    await img.decode();
    const edge = Math.max(img.naturalWidth, img.naturalHeight);
    const scale = Math.min(1, SNAP_EDGE / Math.max(1, edge));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const webp = canvas.toDataURL('image/webp', .86);
    const png = canvas.toDataURL('image/png');
    const compact = webp.startsWith('data:image/webp') && webp.length < png.length ? webp : png;
    return compact.length < dataUrl.length ? compact : dataUrl;
  } catch {
    return dataUrl;
  }
}

/** 将当前活动分组的自动图标压缩为紧凑快照写入 localStorage，供下次冷启动 0ms 同步命中。 */
export async function saveIconSnapshot(links) {
  const keys = collectKeys(links).slice(0, 36);
  const snap = {};
  let bytes = 2;
  for (const key of keys) {
    const hit = cache.get(key);
    if (!hit?.data) continue;
    const data = await shrinkForSnap(hit.data);
    const entry = {
      data,
      tint: hit.tint,
      fill: hit.fill,
      size: hit.size,
      ...(hit.fullBleed && { fullBleed: true }),
    };
    const est = key.length + data.length + 72;
    if (bytes + est > SNAP_MAX_BYTES) break;
    snap[key] = entry;
    bytes += est;
  }
  const serialized = JSON.stringify(snap);
  if (serialized === lastSnapSerialized) return;
  lastSnapSerialized = serialized;
  try { localStorage.setItem(SNAP_KEY, serialized); } catch { /* 存储满时静默降级 */ }
}

async function favicon(page, size) {
  try {
    const endpoint = new URL(chrome.runtime.getURL('/_favicon/'));
    endpoint.searchParams.set('pageUrl', page);
    endpoint.searchParams.set('size', size);
    const response = await fetch(endpoint, { cache: 'no-store', signal: AbortSignal.timeout(2500) });
    return response.ok ? new Uint8Array(await response.arrayBuffer()) : null;
  } catch { return null; }
}

async function placeholder(size) {
  const key = `${size}:${matchMedia('(prefers-color-scheme: dark)').matches}:${Math.round(devicePixelRatio * 100)}`;
  if (!defaultIcons.has(key)) defaultIcons.set(key, favicon('https://liubai-no-favicon.invalid/', size));
  const bytes = await defaultIcons.get(key);
  if (!bytes) defaultIcons.delete(key);
  return bytes;
}

function pagesFor(key, known) {
  const url = new URL(key);
  const pages = new Set([key]);
  url.search = '';
  pages.add(url.href);
  pages.add(url.origin + '/');
  if (url.protocol === 'http:' && !url.port) {
    const secure = new URL(url);
    secure.protocol = 'https:';
    pages.add(secure.href);
    pages.add(secure.origin + '/');
  }
  for (const related of known.slice(0, 3)) pages.add(related);
  if (url.hostname.startsWith('www.') || /^[^.]+\.[^.]+$/.test(url.hostname) && !/^[\d.]+$/.test(url.hostname)) {
    url.hostname = url.hostname.startsWith('www.') ? url.hostname.slice(4) : 'www.' + url.hostname;
    pages.add(url.href);
    pages.add(url.origin + '/');
  }
  return pages;
}

const sameBytes = (a, b) => a && b && a.length === b.length && a.every((v, i) => v === b[i]);

async function findIcon(key, size, known) {
  for (const n of new Set([size, 64, 32])) {
    const blank = await placeholder(n);
    const seen = [];
    let available = false;
    let best = null;
    for (const page of pagesFor(key, known)) {
      const bytes = await favicon(page, n);
      if (!bytes?.length) continue;
      available = true;
      if (sameBytes(bytes, blank) || seen.some((prev) => sameBytes(prev, bytes))) continue;
      seen.push(bytes);
      const describeIcon = await loadDescribeIcon();
      const found = await describeIcon(new Blob([bytes], { type: 'image/png' }), true);
      if (found && iconQuality(found) > iconQuality(best)) best = found;
      if (best?.size >= Math.min(size, 128)) return best;
    }
    if (available) return best;
  }
  return null;
}

function next() {
  while (running < 4 && queue.length) {
    const { key, size, known, resolve, priority } = queue.shift();
    running++;
    findIcon(key, size, known).then((icon) => keep(key, icon, 'browser', size, priority)).then(resolve, () => resolve(null)).finally(() => {
      running--;
      pending.delete(key);
      next();
    });
  }
}

function request(key, size, known, priority) {
  if (pending.has(key)) return pending.get(key);
  const promise = new Promise((resolve) => {
    const task = { key, size, known, resolve, priority };
    if (priority) queue.unshift(task); else queue.push(task);
  });
  pending.set(key, promise);
  next();
  return promise;
}

export function primeIcons(links) {
  const keys = collectKeys(links).filter((key) => {
    const cur = cache.get(key);
    return !cur || cur.snap;
  });
  return readCache(keys.slice(0, MAX_ENTRIES));
}

export async function refreshIcons(links, { pixels = 64, force = false, revisit = false, knownLinks = links } = {}) {
  const keys = collectKeys(links);
  await readCache(keys.filter((key) => {
    const cur = cache.get(key);
    return !cur || cur.snap;
  }));
  if (!keys.length) return;
  const origins = new Map();
  for (const link of knownLinks) {
    for (const entry of linkUrls(link)) {
      const key = iconKey(entry.url);
      if (!key) continue;
      const origin = new URL(key).origin;
      if (!origins.has(origin)) origins.set(origin, new Set());
      const pages = origins.get(origin);
      if (pages.size < 4) pages.add(key);
    }
  }
  const size = pixels <= 64 ? 64 : pixels <= 128 ? 128 : 256;
  const now = Date.now();
  const jobs = [];
  for (const key of keys) {
    const hit = cache.get(key);
    if (!force && hit && !hit.snap) {
      const sharp = hit.size >= Math.min(size, 128);
      if (hit.source === 'site' && sharp) continue;
      const wait = hit.data && sharp ? FRESH : revisit && !hit.data ? 0 : RETRY;
      if (hit.requested >= size && now - hit.t < wait) continue;
    }
    const related = [...(origins.get(new URL(key).origin) || [])].filter((page) => page !== key);
    jobs.push(request(key, size, related, force));
  }
  await Promise.all(jobs);
}
