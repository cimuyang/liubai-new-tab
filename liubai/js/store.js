// 用户设置统一持久化（视觉布局 layout 与功能偏好 prefs 正交分离）。
// 首帧同步缓存仅保存必要的语言、外观、字色与当前分组图标键，实现零闪烁瞬开。

import { clamp, countLinks, emit, initials, locked, normalizeUrl, shortText, today, uid, validHttpsTemplate } from './dom.js';
import { setLocale, t } from './i18n.js';
import { transaction } from './db.js';
import { validSlot } from './link-positions.js';

const KEY = 'liubai';
const SEARCH_KEY = 'liubai-search';
const DEVICE = 'liubai-device-';
const BACKUPS = 'liubai-backups';
export const DATA_VERSION = 7;
export const MAX_MULTI_URLS = 24;
export const MAX_CUSTOM_SHORTCUTS = 24;

/** 纯视觉布局（由布局预设保存与切换，不含功能偏好）。 */
export const defaultLayout = () => ({
  clock: { visible: true, x: .5, y: .17, scale: 1, font: 'sans', weight: 200 },
  date: { visible: true, x: .5, y: .275, scale: 1, format: 'long', lunar: false },
  search: { visible: true, x: .5, y: .375, scale: 1, shape: 'pill', width: 30, height: 2.9, textSize: 1 },
  weather: { visible: false, x: .91, y: .08, scale: 1, compact: false, range: true },
  links: {
    visible: true, x: .5, y: .465, scale: 1, columns: 8, align: 'center', gap: 1.3, radius: 26,
    arrangement: 'auto', iconPad: 'normal', labels: true, iconBackground: 'solid',
  },
  tabs: { visible: true, x: .5, y: .93, scale: 1, surface: 'glass' },
  note: { visible: false, x: .5, y: .82, scale: 1, width: 22, height: 0, textSize: 1, align: 'center', surface: 'ink' },
});

/** 跨布局保留的功能偏好（随备份导出，不因切换布局预设而重置）。 */
export const defaultPrefs = () => ({
  language: 'auto',
  hour24: true,
  seconds: false,
  weatherCity: null,
  weatherUnit: 'C',
  weatherClick: true,
  newTab: false,
  tabsWheel: true,
  searchEngine: 'default',
  searchCustom: '',
  searchShortcuts: true,
  customShortcuts: null,
});

const list = (v) => (Array.isArray(v) ? v : []);
const string = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const choice = (v, options, fallback) => (options.includes(v) ? v : fallback);
const number = (v, min, max, fallback) => (Number.isFinite(v) ? clamp(v, min, max) : fallback);
const color = (v) => (typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? v.toLowerCase() : '');
const stableId = (v, prefix) => (typeof v === 'string' && /^[a-z0-9_-]{3,24}$/i.test(v) ? v : uid(prefix));

export const isIconImage = (v) => typeof v === 'string' && v.length <= 700_000
  && /^data:image\/(?:png|webp|jpeg|gif|avif|svg\+xml|x-icon|vnd\.microsoft\.icon);base64,[a-z0-9+/]+={0,2}$/i.test(v);

export const isMultiLink = (link) => Array.isArray(link?.urls) && link.urls.length > 1;

export function linkUrls(link) {
  if (isMultiLink(link)) return link.urls;
  return link?.url ? [{ url: link.url, ...(link.name && { name: link.name }) }] : [];
}

function normalizeSubUrl(entry) {
  const rawUrl = typeof entry === 'string' ? entry : entry?.url;
  const url = typeof rawUrl === 'string' && rawUrl.length <= 8192 && normalizeUrl(rawUrl);
  if (!url) return null;
  const name = typeof entry === 'object' && entry ? string(entry.name, 128) : '';
  return name ? { url, name } : { url };
}

export function normalizeLink(value) {
  const rawUrls = list(value?.urls).map(normalizeSubUrl).filter(Boolean).slice(0, MAX_MULTI_URLS);
  const singleUrl = typeof value?.url === 'string' && value.url.length <= 8192 && normalizeUrl(value.url);
  const url = rawUrls[0]?.url || singleUrl;
  if (!url) return null;
  const urls = rawUrls.length > 1 ? rawUrls : null;
  const name = string(value?.name, 256);
  const oldLetter = value?.icon === 'letter';
  const icon = oldLetter || value?.icon === 'text' ? 'text' : isIconImage(value?.icon) ? value.icon : '';
  const text = shortText(value?.iconText) || (oldLetter ? initials(name, url) : '');
  const bg = color(value?.iconBg);
  const fg = color(value?.iconFg);
  const fill = icon.startsWith('data:') && color(value?.iconFill);
  return {
    id: stableId(value?.id, 'l'),
    name,
    url,
    ...(urls && { urls }),
    ...(validSlot(value?.slot) && { slot: value.slot }),
    ...(icon && { icon }),
    ...(text && { iconText: text }),
    ...(bg && { iconBg: bg }),
    ...(fg && { iconFg: fg }),
    ...(fill && { iconFill: fill }),
    ...(icon.startsWith('data:') && value?.iconFit === 'contain' && { iconFit: 'contain' }),
  };
}

function normalizeCity(city) {
  const name = string(city?.name, 64);
  if (!name || !Number.isFinite(city?.lat) || !Number.isFinite(city?.lon)
    || Math.abs(city.lat) > 90 || Math.abs(city.lon) > 180) return null;
  const en = string(city?.en, 64);
  return { name, ...(en && { en }), lat: Math.round(city.lat * 10) / 10, lon: Math.round(city.lon * 10) / 10 };
}

function normalizeCustomShortcuts(raw) {
  if (!Array.isArray(raw)) return null;
  const seen = new Set();
  const out = [];
  for (const item of raw) {
    const prefix = string(item?.prefix, 6).toLowerCase();
    const label = string(item?.label, 32);
    const template = string(item?.template, 2048);
    if (!/^[a-z0-9]{1,6}$/.test(prefix) || seen.has(prefix) || !validHttpsTemplate(template)) continue;
    seen.add(prefix);
    out.push({ prefix, label: label || prefix.toUpperCase(), template });
    if (out.length >= MAX_CUSTOM_SHORTCUTS) break;
  }
  return out;
}

function migrateIconPad(links) {
  if (['compact', 'normal', 'airy'].includes(links?.iconPad)) return links.iconPad;
  const ratio = Number(links?.icon);
  if (!ratio) return 'normal';
  return ratio < .62 ? 'airy' : ratio > .8 ? 'compact' : 'normal';
}

function normalizeLayout(raw) {
  const result = defaultLayout();
  for (const [id, block] of Object.entries(result)) {
    const source = raw?.[id];
    for (const key of Object.keys(block)) {
      if (typeof block[key] === 'boolean' && typeof source?.[key] === 'boolean') block[key] = source[key];
    }
    block.x = number(source?.x, 0, 1, block.x);
    block.y = number(source?.y, 0, 1, block.y);
    block.scale = number(source?.scale, .4, 3, block.scale);
  }
  result.clock.font = choice(raw?.clock?.font, ['sans', 'serif', 'mono'], 'sans');
  result.clock.weight = choice(raw?.clock?.weight, [200, 300, 400, 500, 600, 700], result.clock.weight);
  result.clock.weight = result.clock.weight <= 300 ? 200 : result.clock.weight <= 500 ? 400 : 600;
  result.date.format = choice(raw?.date?.format, ['long', 'full', 'short'], 'long');

  const searchScale = Number.isFinite(raw?.search?.scale) && raw.search.scale !== 1 ? clamp(raw.search.scale, .4, 3) : 1;
  result.search.scale = 1;
  result.search.shape = choice(raw?.search?.shape, ['pill', 'soft'], 'pill');
  result.search.width = Math.round(clamp(number(raw?.search?.width, 16, 60, 30) * searchScale, 16, 60) * 100) / 100;
  result.search.height = Math.round(clamp(number(raw?.search?.height, 2.2, 4.5, 2.9) * searchScale, 2.2, 4.5) * 100) / 100;
  result.search.textSize = Math.round(clamp(number(raw?.search?.textSize, .7, 1.5, 1) * searchScale, .7, 1.5) * 100) / 100;

  const links = raw?.links;
  Object.assign(result.links, {
    arrangement: choice(links?.arrangement, ['auto', 'fixed'], 'auto'),
    columns: Math.round(number(links?.columns, 2, 14, 8)),
    align: choice(links?.align, ['left', 'center', 'right'], 'center'),
    gap: number(links?.gap, .4, 4, 1.3),
    radius: number(links?.radius, 0, 50, 26),
    iconPad: migrateIconPad(links),
    iconBackground: choice(links?.iconBackground, ['glass', 'solid'], 'solid'),
  });

  result.tabs.surface = choice(raw?.tabs?.surface, ['glass', 'plain'], 'glass');

  const note = raw?.note;
  const noteScale = Number.isFinite(note?.scale) && note.scale !== 1 ? clamp(note.scale, .4, 3) : 1;
  const rawHeight = Number(note?.height);
  Object.assign(result.note, {
    scale: 1,
    width: Math.round(clamp(number(note?.width, 14, 48, 22) * noteScale, 14, 48) * 100) / 100,
    height: rawHeight > 0 ? Math.round(clamp(rawHeight * noteScale, 3, 28) * 100) / 100 : 0,
    textSize: Math.round(clamp(number(note?.textSize, .7, 1.5, 1) * noteScale, .7, 1.5) * 100) / 100,
    align: choice(note?.align, ['left', 'center', 'right'], 'center'),
    surface: choice(note?.surface, ['ink', 'glass'], 'ink'),
  });
  return result;
}

function normalizePrefs(raw, rawLayout) {
  const p = defaultPrefs();
  const src = raw || {};
  const bool = (a, b, fallback) => (typeof a === 'boolean' ? a : typeof b === 'boolean' ? b : fallback);
  p.language = choice(src.language, ['auto', 'zh', 'en'], 'auto');
  p.hour24 = bool(src.hour24, rawLayout?.clock?.hour24, p.hour24);
  p.seconds = bool(src.seconds, rawLayout?.clock?.seconds, p.seconds);
  p.weatherCity = normalizeCity(src.weatherCity ?? rawLayout?.weather?.city);
  p.weatherUnit = choice(src.weatherUnit ?? rawLayout?.weather?.unit, ['C', 'F'], 'C');
  p.weatherClick = typeof src.weatherClick === 'boolean' ? src.weatherClick : true;
  p.newTab = bool(src.newTab, rawLayout?.links?.newTab, p.newTab);
  p.tabsWheel = bool(src.tabsWheel, rawLayout?.tabs?.wheel, p.tabsWheel);
  p.searchEngine = choice(src.searchEngine, ['default', 'google', 'bing', 'custom'], 'default');
  p.searchCustom = typeof src.searchCustom === 'string' ? src.searchCustom.trim().slice(0, 8192) : '';
  p.searchShortcuts = typeof src.searchShortcuts === 'boolean' ? src.searchShortcuts : true;
  p.customShortcuts = normalizeCustomShortcuts(src.customShortcuts);
  return p;
}

export function normalize(raw) {
  const a = raw?.appearance;
  const groups = list(raw?.groups).filter((group) => group && typeof group === 'object').map((group) => ({
    id: stableId(group.id, 'g'),
    name: string(group.name, 64) || t('未命名', 'Untitled'),
    links: list(group.links).map(normalizeLink).filter(Boolean),
  }));
  return {
    version: DATA_VERSION,
    appearance: {
      ink: choice(a?.ink, ['auto', 'light', 'dark', 'custom'], 'auto'),
      inkColor: color(a?.inkColor) || '#ffffff',
      inkShadow: a?.inkShadow !== false,
      theme: choice(a?.theme, ['auto', 'light', 'dark'], 'auto'),
      wallpaper: choice(a?.wallpaper, ['mist', 'dawn', 'sage', 'lilac', 'plain', 'image'], 'mist'),
      dim: number(a?.dim, 0, .7, .15),
      blur: number(a?.blur, 0, 40, 0),
      bing: choice(a?.bing, ['off', 'manual', 'daily'], 'off'),
    },
    layout: normalizeLayout(raw?.layout),
    prefs: normalizePrefs(raw?.prefs, raw?.layout),
    layouts: list(raw?.layouts).filter((item) => string(item?.name, 64))
      .map((item) => ({ name: string(item.name, 64), layout: normalizeLayout(item.layout) })),
    groups: groups.length ? groups : [{ id: uid('g'), name: t('常用', 'Home'), links: [] }],
    note: typeof raw?.note === 'string' ? raw.note.slice(0, 4000) : '',
  };
}

export let state;
export let recoveryDraft;
export let initialSearchStore = null;
export const local = {
  active: 0, weather: null, image: null, imageDark: null,
  bingDay: '', bingTry: 0, hinted: false, focusHinted: false,
};
const listeners = [];
let baseline;
let timer;
let writing;
let replacing = false;
let pending = false;
let syncNeeded = false;
let syncing = false;
let lastLookSerialized = '';
let lastIconsSerialized = '';

const readDevice = (key) => { try { return JSON.parse(localStorage.getItem(key)); } catch { return null; } };
const writeDevice = (key, value) => { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* 首帧缓存可重建 */ } };

export function saveLocal(...keys) {
  for (const key of keys) writeDevice(DEVICE + key, local[key]);
  if (keys.includes('active')) writeActiveIconsCache();
}

export function writeActiveIconsCache() {
  if (!state) return;
  const group = state.groups[clamp(local.active, 0, Math.max(0, state.groups.length - 1))];
  const urls = [];
  const seen = new Set();
  for (const link of group?.links || []) {
    if (link.icon) continue;
    for (const entry of linkUrls(link)) {
      if (entry.url && !seen.has(entry.url)) {
        seen.add(entry.url);
        urls.push(entry.url);
        if (urls.length >= 36) break;
      }
    }
    if (urls.length >= 36) break;
  }
  const serialized = JSON.stringify(urls);
  if (serialized === lastIconsSerialized) return;
  lastIconsSerialized = serialized;
  try { localStorage.setItem(DEVICE + 'activeIcons', serialized); } catch { /* 首帧缓存可重建 */ }
}

export function writeLookCache(inkPatch) {
  if (!state) return;
  const existing = readDevice(DEVICE + 'look') || {};
  const inkCache = { ...(existing.inkCache || {}), ...(inkPatch || {}) };
  const serialized = JSON.stringify({ ...state.appearance, language: state.prefs.language, inkCache });
  if (serialized === lastLookSerialized) return;
  lastLookSerialized = serialized;
  try { localStorage.setItem(DEVICE + 'look', serialized); } catch { /* 首帧缓存可重建 */ }
}

const readSettings = async () => (await chrome.storage.local.get(KEY))[KEY];
const readSearchRaw = async () => (await chrome.storage.local.get(SEARCH_KEY))[SEARCH_KEY];
const same = (a, b) => a === b || JSON.stringify(a) === JSON.stringify(b);
const notify = () => listeners.forEach((fn) => fn());

function adopt(next) {
  if (!same(state.appearance, next.appearance)) Object.assign(state.appearance, next.appearance);
  if (!same(state.prefs, next.prefs)) Object.assign(state.prefs, next.prefs);
  for (const key of ['layout', 'layouts', 'groups', 'note']) {
    if (!same(state[key], next[key])) state[key] = next[key];
  }
  setLocale(state.prefs.language);
}

export async function load() {
  // 复用 boot.js 已解析的大对象（image / imageDark），避免冷启动重复 JSON.parse
  const boot = window.__LIUBAI_BOOT__;
  for (const key of Object.keys(local)) {
    const val = (key === 'image' || key === 'imageDark') && boot && key in boot
      ? boot[key]
      : readDevice(DEVICE + key);
    if (val !== null && val !== undefined) local[key] = val;
  }
  if (!Number.isInteger(local.active)) local.active = 0;

  let raw = null;
  let loadFailed = false;
  try {
    const [storedRaw, searchRaw] = await Promise.all([readSettings(), readSearchRaw().catch(() => null)]);
    initialSearchStore = searchRaw || null;
    raw = storedRaw;

    if (raw && raw.version < DATA_VERSION) {
      raw = await locked(KEY, async () => {
        const stored = await readSettings();
        if (stored?.version >= DATA_VERSION) return stored;
        const next = normalize(stored || {});
        if (searchRaw && (!stored || stored.version < 5)) {
          if (['default', 'google', 'bing', 'custom'].includes(searchRaw.engine)) next.prefs.searchEngine = searchRaw.engine;
          if (typeof searchRaw.custom === 'string' && searchRaw.custom.trim()) next.prefs.searchCustom = searchRaw.custom.trim().slice(0, 8192);
        }
        await chrome.storage.local.set({ [KEY]: next });
        return next;
      });
    }
  } catch {
    loadFailed = true;
  }
  setLocale(raw?.prefs?.language || 'auto');
  baseline = normalize(raw);
  state = structuredClone(baseline);
  setLocale(state.prefs.language);
  lastLookSerialized = localStorage.getItem(DEVICE + 'look') || '';
  lastIconsSerialized = localStorage.getItem(DEVICE + 'activeIcons') || '';
  writeLookCache();
  writeActiveIconsCache();
  return { loadFailed };
}

function mergeGroups(base, draft, stored) {
  if (same(base, draft)) return { value: stored, conflict: false };
  if (same(base, stored) || same(draft, stored)) return { value: draft, conflict: false };
  if (base.length === draft.length && base.length === stored.length
    && base.every((g, i) => g.id && g.id === draft[i].id && g.id === stored[i].id)) {
    let conflict = false;
    const merged = stored.map((cur, i) => {
      if (same(base[i], draft[i])) return cur;
      if (same(base[i], cur) || same(draft[i], cur)) return draft[i];
      conflict = true;
      return cur;
    });
    return { value: merged, conflict };
  }
  return { value: stored, conflict: true };
}

function mergeChanges(base, draft, stored) {
  const next = structuredClone(stored);
  let conflict = false;
  const apply = (before, proposed, current, target, key) => {
    if (same(before[key], proposed[key])) return;
    if (!same(before[key], current[key]) && !same(proposed[key], current[key])) { conflict = true; return; }
    target[key] = proposed[key];
  };
  const groupResult = mergeGroups(base.groups, draft.groups, stored.groups);
  next.groups = groupResult.value;
  if (groupResult.conflict) conflict = true;
  apply(base, draft, stored, next, 'layouts');
  apply(base, draft, stored, next, 'note');
  for (const key of Object.keys(base.appearance)) apply(base.appearance, draft.appearance, stored.appearance, next.appearance, key);
  for (const key of Object.keys(base.prefs)) apply(base.prefs, draft.prefs, stored.prefs, next.prefs, key);
  for (const [id, block] of Object.entries(base.layout)) {
    for (const key of Object.keys(block)) apply(block, draft.layout[id], stored.layout[id], next.layout[id], key);
  }
  return { next, conflict };
}

export function save(immediate = false) {
  pending = true;
  clearTimeout(timer);
  if (immediate) return flush();
  timer = setTimeout(flush, 90);
}

function assertWritable(raw) {
  if (raw?.version > DATA_VERSION) throw new Error(t('这些设置来自较新版本的留白', 'These settings come from a newer version of Liubai'));
}

function flush() {
  clearTimeout(timer);
  if (writing || replacing || !pending) return writing;
  pending = false;
  const draft = structuredClone(state);
  const base = baseline;
  let failed = false;
  writing = locked(KEY, async () => {
    const raw = await readSettings();
    assertWritable(raw);
    const stored = normalize(raw ?? base);
    const result = mergeChanges(base, draft, stored);
    if (!raw || !same(stored, result.next)) await chrome.storage.local.set({ [KEY]: result.next });
    return result;
  }).then(({ next, conflict }) => {
    const edits = state;
    const rebased = mergeChanges(draft, edits, next);
    const recovery = conflict || rebased.conflict ? structuredClone(edits) : null;
    baseline = next;
    writeLookCache();
    writeActiveIconsCache();
    if (!same(rebased.next, edits)) { adopt(rebased.next); notify(); }
    if (recovery) {
      recoveryDraft = recovery;
      emit('save-issue', { draft: recovery, conflict: true });
    }
  }).catch(() => {
    failed = true;
    pending = true;
    emit('save-issue', { draft: state, conflict: false });
  }).finally(() => {
    writing = null;
    if (!replacing && pending && !failed) flush();
    else syncExternal();
  });
  return writing;
}

export async function replaceState(input) {
  replacing = true;
  try {
    await writing;
    const next = normalize(input);
    await locked(KEY, async () => {
      assertWritable(await readSettings());
      await chrome.storage.local.set({ [KEY]: next });
    });
    clearTimeout(timer);
    pending = false;
    baseline = next;
    state = structuredClone(next);
    setLocale(state.prefs.language);
    writeLookCache();
    writeActiveIconsCache();
  } finally {
    replacing = false;
    if (pending) flush();
    else syncExternal();
  }
}

export function onExternalChange(fn) { listeners.push(fn); }

async function syncExternal() {
  if (!state || writing || replacing || pending || syncing || !syncNeeded) return;
  syncNeeded = false;
  syncing = true;
  try {
    const next = normalize(await readSettings());
    if (writing || replacing || pending) {
      syncNeeded = true;
    } else if (!same(next, baseline)) {
      baseline = next;
      adopt(structuredClone(next));
      writeLookCache();
      writeActiveIconsCache();
      notify();
    }
  } catch { /* 下次保存或收到变更时再读 */ }
  finally {
    syncing = false;
    if (syncNeeded) syncExternal();
  }
}

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local' || !changes[KEY]) return;
  syncNeeded = true;
  syncExternal();
});

addEventListener('storage', (e) => {
  if (!state || !e.key?.startsWith(DEVICE)) return;
  const key = e.key.slice(DEVICE.length);
  if (key === 'active' || !Object.hasOwn(local, key)) return;
  local[key] = readDevice(e.key);
  if (key === 'image' || key === 'imageDark') emit('wallpaper-file');
  if (key === 'weather') emit('weather-cache');
});
addEventListener('visibilitychange', () => { if (document.hidden && pending) flush(); });
addEventListener('pagehide', flush);

const backupStore = (mode, run) => transaction(BACKUPS, 'days', mode, run);

export async function autoBackup() {
  const count = countLinks(baseline);
  if (!count && !baseline?.note?.trim()) return;
  const day = today();
  await locked(BACKUPS, async () => {
    await backupStore('readwrite', (store) => {
      const existingReq = store.get(day);
      existingReq.onsuccess = () => {
        const existing = existingReq.result;
        if (!existing || (!countLinks(existing) && count > 0)) store.put(baseline, day);
        const keysReq = store.getAllKeys();
        keysReq.onsuccess = () => {
          for (const key of [...new Set([...keysReq.result, day])].sort().slice(0, -7)) store.delete(key);
        };
      };
    });
  });
}

export async function listBackups() {
  const map = {};
  const { keys, values } = await backupStore('readonly', (store) => ({
    keys: store.getAllKeys(), values: store.getAll(),
  })).catch(() => ({}));
  if (keys) keys.result.forEach((day, i) => { map[day] = values.result[i]; });
  return map;
}
