// 基础工具：DOM 安全挂载、内置图标、事件总线、指针跟踪、按需样式、网址与多开编排。

import { t } from './i18n.js';

export const clamp = (v, min, max) => Math.min(max, Math.max(min, v));
export const today = () => new Date().toLocaleDateString('sv'); // YYYY-MM-DD
export const uid = (prefix = 'i') => `${prefix}_${crypto.randomUUID().slice(0, 8)}`;
export const locked = (name, work) => (navigator.locks ? navigator.locks.request(name, work) : work());
export const countLinks = (data) => (data?.groups || []).reduce((n, g) => n + (g?.links?.length || 0), 0);
const segmenter = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter() : null;

export function validHttpsTemplate(value) {
  try {
    const raw = String(value || '');
    const u = new URL(raw.replaceAll('{query}', 'test'));
    return raw.includes('{query}') && u.protocol === 'https:' && !u.username && !u.password;
  } catch { return false; }
}

let chromeCssPromise = null;
/** 按需加载弹窗、菜单、设置中心与编辑模式样式，不阻塞新标签页首帧绘制。 */
export function ensureChromeCss() {
  if (chromeCssPromise) return chromeCssPromise;
  const existing = document.querySelector('link[data-liubai-chrome]');
  if (existing) return chromeCssPromise = Promise.resolve();
  chromeCssPromise = new Promise((resolve) => {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = 'css/chrome.css';
    link.dataset.liubaiChrome = '1';
    link.onload = () => resolve();
    link.onerror = () => resolve();
    document.head.append(link);
  });
  return chromeCssPromise;
}

export function shortText(value, max = 4) {
  const clean = typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, '').trim() : '';
  let text = '';
  let count = 0;
  for (const part of segmenter?.segment(clean) ?? clean) {
    if (count++ === max) break;
    text += part.segment ?? part;
  }
  return text;
}

export const initials = (name, url) => shortText(name, 1).toUpperCase() || shortText(hostOf(url), 1).toUpperCase() || '?';

const cleanKids = (kids) => kids.flat(Infinity).filter((k) => k != null && k !== false);

/** 安全替换子节点，自动过滤 false / null / undefined，杜绝布尔值渲染为文本节点。 */
export function mount(el, ...kids) {
  el.replaceChildren(...cleanKids(kids));
  return el;
}

/** 创建元素。props 支持 class / text / dataset / on<event> 以及任意属性。 */
export function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  for (const [key, val] of Object.entries(props || {})) {
    if (val == null || val === false) continue;
    if (key === 'class') el.className = val;
    else if (key === 'text') el.textContent = val;
    else if (key === 'dataset') Object.assign(el.dataset, val);
    else if (key.startsWith('on')) el.addEventListener(key.slice(2), val);
    else if (key in el) el[key] = val;
    else el.setAttribute(key, val);
  }
  el.append(...cleanKids(kids));
  return el;
}

const CLOUD = 'M7 18.5a4.2 4.2 0 0 1-.6-8.36 5.6 5.6 0 0 1 10.9-.9A4.7 4.7 0 0 1 17.3 18.5Z';
const HIGH_CLOUD = `<path d="${CLOUD}" transform="translate(0 -3)"/>`;
const PATHS = {
  plus: '<path d="M12 5v14M5 12h14"/>',
  close: '<path d="M6 6l12 12M18 6 6 18"/>',
  check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
  chevron: '<path d="m9 6 6 6-6 6"/>',
  back: '<path d="m15 6-6 6 6 6"/>',
  copy: '<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',
  search: '<circle cx="11" cy="11" r="6.5"/><path d="m16 16 4.5 4.5"/>',
  undo: '<path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/>',
  redo: '<path d="m15 14 5-5-5-5"/><path d="M20 9H9.5a5.5 5.5 0 0 0 0 11H13"/>',
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>',
  calc: '<rect x="5" y="3.5" width="14" height="17" rx="2.5"/><path d="M8.5 8h7M9 13h.01M12 13h.01M15 13h.01M9 16.5h.01M12 16.5h.01M15 16.5h.01"/>',
  up: '<path d="m6 15 6-6 6 6"/>',
  down: '<path d="m6 9 6 6 6-6"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4"/>',
  moon: '<path d="M20 14.2A8 8 0 1 1 9.8 4a6.4 6.4 0 0 0 10.2 10.2Z"/>',
  cloud: `<path d="${CLOUD}"/>`,
  partly: '<path d="M8 2.5V4M2.5 8H4M4.1 4.1l1.1 1.1M11.9 4.1l-1.1 1.1M5 9.4a3.2 3.2 0 0 1 5.8-2.7"/><path d="M9 19.5a3.6 3.6 0 0 1-.5-7.17 4.8 4.8 0 0 1 9.3-.77A4 4 0 0 1 17.8 19.5Z"/>',
  rain: `${HIGH_CLOUD}<path d="m8.5 18.5-1 2.5M12.5 18.5l-1 2.5M16.5 18.5l-1 2.5"/>`,
  snow: `${HIGH_CLOUD}<path d="M8 19.5h.01M12 21h.01M16 19.5h.01" stroke-width="2.4"/>`,
  thunder: `${HIGH_CLOUD}<path d="m12.8 16.2-2.2 3h3l-2.2 3"/>`,
  fog: '<path d="M5 9h14M3.5 13h17M6 17h12"/>',
};
const tpl = document.createElement('template');

/** 线性图标（内置，无外部资源）。 */
export function svg(name) {
  tpl.innerHTML = `<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${PATHS[name] || ''}</svg>`;
  return tpl.content.firstChild;
}

const bus = new EventTarget();
export function on(name, fn) {
  const listener = (e) => fn(e.detail);
  bus.addEventListener(name, listener);
  return () => bus.removeEventListener(name, listener);
}
export const emit = (name, detail) => bus.dispatchEvent(new CustomEvent(name, { detail }));

/** 跟踪一次按下之后的指针移动，直到松开。 */
export function track(onMove, onEnd) {
  const end = (e) => {
    removeEventListener('pointermove', onMove);
    removeEventListener('pointerup', end);
    removeEventListener('pointercancel', end);
    onEnd?.(e);
  };
  addEventListener('pointermove', onMove);
  addEventListener('pointerup', end);
  addEventListener('pointercancel', end);
  return end;
}

export function hostOf(url) {
  try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return ''; }
}

const SAFE_SCHEMES = ['http:', 'https:', 'edge:', 'chrome:', 'file:', 'about:'];

function validBareHost(host) {
  if (!host) return false;
  if (/^localhost$/i.test(host)) return true;
  const ipv4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4) return ipv4.slice(1, 5).every((n) => Number(n) <= 255);
  if (!host.includes('.')) return false;
  const tld = host.split('.').at(-1);
  return /^(?:[a-z]{2,24}|xn--[a-z0-9-]{2,})$/i.test(tld);
}

/** 把输入整理成可用网址；不合法、纯普通文本或不安全（如 javascript:）时返回 null。 */
export function normalizeUrl(input) {
  const text = String(input || '').trim();
  if (!text || /\s/.test(text)) return null;
  const hasScheme = /^([a-z][a-z0-9+.-]*:\/\/|(about|edge|chrome):)/i.test(text);
  const candidates = hasScheme ? [text] : [`https://${text}`];
  if (!hasScheme && /^(localhost|127\.|192\.168\.|10\.)/i.test(text)) candidates.unshift(`http://${text}`);
  for (const candidate of candidates) {
    try {
      const url = new URL(candidate);
      if (!SAFE_SCHEMES.includes(url.protocol)) continue;
      if (!hasScheme && !validBareHost(url.hostname)) continue;
      return url.href;
    } catch { /* 尝试下一个 */ }
  }
  return null;
}

const isEdge = /\bEdg\//.test(navigator.userAgent);
const internalPages = new Set(['downloads', 'extensions', 'history', 'settings', 'version', 'flags', 'newtab', 'bookmarks', 'favorites']);

function resolveBrowserUrl(url) {
  const page = new URL(url);
  if (['chrome:', 'edge:'].includes(page.protocol) && internalPages.has(page.hostname)) {
    const host = page.hostname === 'bookmarks' || page.hostname === 'favorites'
      ? (isEdge ? 'favorites' : 'bookmarks') : page.hostname;
    return `${isEdge ? 'edge' : 'chrome'}://${host}${page.pathname}${page.search}${page.hash}`;
  }
  return url;
}

/** 打开单个网址，兼容 Edge / Chrome 内部页与前后台策略。 */
export async function openUrl(url, options = false) {
  const opts = typeof options === 'boolean' ? { newTab: options, active: true } : { newTab: false, active: true, ...options };
  try {
    const resolved = resolveBrowserUrl(url);
    if (opts.newTab) {
      await chrome.tabs.create({
        url: resolved,
        active: opts.active !== false,
        ...(Number.isInteger(opts.index) && { index: opts.index }),
      });
    } else if (/^https?:/.test(resolved)) {
      location.href = resolved;
    } else {
      await chrome.tabs.update({ url: resolved });
    }
  } catch {
    emit('notice', String(url).startsWith('file:')
      ? t('无法打开本地文件，请检查扩展的文件访问权限', 'Cannot open local file. Check extension file access permissions.')
      : t('浏览器无法打开这个地址', 'The browser cannot open this address'));
  }
}

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** 批量顺序打开多个网址（首址复用当前空白新标签页，绝不留空白孤岛；零额外权限）。 */
export async function openUrls(rawUrls, { newTab = false, active = true } = {}) {
  const list = rawUrls.map((item) => normalizeUrl(typeof item === 'string' ? item : item?.url)).filter(Boolean);
  if (!list.length) return;
  if (list.length === 1) { await openUrl(list[0], { newTab, active }); return; }

  let baseIndex = null;
  try {
    const currentTab = await chrome.tabs?.getCurrent?.();
    if (Number.isInteger(currentTab?.index)) baseIndex = currentTab.index;
  } catch { /* 非扩展标签环境降级处理 */ }

  let failed = 0;
  const createTab = async (url, offset, shouldActivate) => {
    try {
      await chrome.tabs.create({
        url: resolveBrowserUrl(url),
        active: shouldActivate,
        ...(baseIndex !== null && { index: baseIndex + offset }),
      });
    } catch { failed++; }
  };

  if (newTab) {
    for (let i = 0; i < list.length; i++) {
      await createTab(list[i], i + 1, i === 0 && active);
      if (list.length >= 6 && i < list.length - 1 && i % 3 === 2) await pause(45);
    }
  } else {
    for (let i = 1; i < list.length; i++) {
      await createTab(list[i], i, false);
      if (list.length >= 6 && i < list.length - 1 && i % 3 === 0) await pause(45);
    }
    if (failed) emit('notice', t(`${failed} 个网址无法打开`, `${failed} URL(s) could not be opened`));
    await openUrl(list[0], { newTab: false });
    return;
  }
  if (failed) emit('notice', t(`${failed} 个网址无法打开`, `${failed} URL(s) could not be opened`));
}

export async function searchWeb(text, { newTab = false } = {}) {
  try {
    await chrome.search.query({ text, disposition: newTab ? 'NEW_TAB' : 'CURRENT_TAB' });
  } catch {
    emit('notice', t('无法调用浏览器搜索，请在地址栏搜索', 'Browser search unavailable. Use the address bar.'));
  }
}

export async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch { return false; }
}

const activePickers = new Set();
export function pickFile(accept) {
  return new Promise((resolve) => {
    const input = h('input', { type: 'file', accept });
    activePickers.add(input);
    const finish = (file) => { activePickers.delete(input); resolve(file); };
    input.addEventListener('change', () => finish(input.files[0] || null), { once: true });
    input.addEventListener('cancel', () => finish(null), { once: true });
    input.click();
  });
}
