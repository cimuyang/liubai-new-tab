// 搜索引擎逻辑、自定义快捷前缀、纯本地数学计算与本机搜索历史。

import { state, initialSearchStore } from './store.js';
import { openUrl, searchWeb, emit } from './dom.js';
import { isEn, t } from './i18n.js';

const KEY = 'liubai-search';
const defaults = { enabled: false, history: [] };
let localHistory = { ...defaults };

export const SEARCH_ENGINES = {
  google: 'https://www.google.com/search?q={query}',
  bing: 'https://www.bing.com/search?q={query}',
};

export function defaultShortcuts() {
  return [
    { prefix: 'g', label: t('谷歌', 'Google'), template: SEARCH_ENGINES.google },
    { prefix: 'b', label: t('必应', 'Bing'), template: SEARCH_ENGINES.bing },
    { prefix: 'gh', label: 'GitHub', template: 'https://github.com/search?q={query}' },
    {
      prefix: 'wk',
      label: t('维基百科', 'Wikipedia'),
      template: isEn()
        ? 'https://en.wikipedia.org/w/index.php?search={query}'
        : 'https://zh.wikipedia.org/w/index.php?search={query}',
    },
    { prefix: 'yt', label: 'YouTube', template: 'https://www.youtube.com/results?search_query={query}' },
    { prefix: 'bi', label: t('B 站', 'Bilibili'), template: 'https://search.bilibili.com/all?keyword={query}' },
  ];
}

export function getShortcuts() {
  return Array.isArray(state?.prefs?.customShortcuts) ? state.prefs.customShortcuts : defaultShortcuts();
}

export const validShortcutPrefix = (prefix) => /^[a-z0-9]{1,6}$/i.test(String(prefix || '').trim());

const FILE_EXTS = new Set([
  'js', 'mjs', 'cjs', 'ts', 'tsx', 'jsx', 'css', 'scss', 'less', 'html', 'htm', 'xml', 'json',
  'md', 'txt', 'csv', 'pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'zip', 'rar', '7z',
  'png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'ico', 'mp3', 'mp4', 'mov', 'avi', 'exe', 'dmg',
  'py', 'go', 'rs', 'rb', 'java', 'cpp', 'hpp', 'vue', 'svelte', 'yaml', 'yml', 'toml', 'ini', 'env',
]);

export function looksLikeUrl(text) {
  if (!text || /\s/.test(text)) return false;
  if (/^(https?|edge|chrome|file):\/\/\S+$/i.test(text) || /^about:[a-z0-9-]+$/i.test(text)) return true;
  if (/^localhost(:\d+)?(\/\S*)?$/i.test(text)) return true;
  const ipv4 = text.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})(:\d+)?(\/\S*)?$/);
  if (ipv4) return ipv4.slice(1, 5).every((n) => Number(n) <= 255);
  const hostMatch = text.match(/^([a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+)(:\d+)?(\/\S*)?$/i);
  if (!hostMatch) return false;
  const [, host, port, path] = hostMatch;
  const tld = host.split('.').at(-1).toLowerCase();
  if (!/^[a-z]{2,24}$/.test(tld)) return false;
  if (!port && !path && FILE_EXTS.has(tld)) return false;
  return true;
}

export function parseShortcut(text) {
  if (!state?.prefs?.searchShortcuts) return null;
  const match = text.match(/^([a-z0-9]{1,6})\s+(.+)$/i);
  if (!match) return null;
  const prefix = match[1].toLowerCase();
  const entry = getShortcuts().find((item) => item.prefix === prefix);
  if (!entry) return null;
  const query = match[2].trim();
  return query ? { ...entry, prefix, query } : null;
}

export function evaluateMath(raw) {
  if (!state?.prefs?.searchShortcuts) return null;
  const s = raw.replaceAll('×', '*').replaceAll('÷', '/').replaceAll('（', '(').replaceAll('）', ')').replace(/\s+/g, '');
  if (!s || s.length > 80 || !/[+\-*/%^]/.test(s) || !/^[0-9.+\-*/%^()]+$/.test(s) || /^-?\d+(?:\.\d+)?$/.test(s)) return null;
  let pos = 0;
  const peek = () => s[pos];
  const expr = () => {
    let v = term();
    while (peek() === '+' || peek() === '-') v = s[pos++] === '+' ? v + term() : v - term();
    return v;
  };
  const term = () => {
    let v = power();
    while (peek() === '*' || peek() === '/' || peek() === '%') {
      const op = s[pos++];
      const r = power();
      v = op === '*' ? v * r : op === '/' ? (r === 0 ? NaN : v / r) : v % r;
    }
    return v;
  };
  const power = () => {
    let b = unary();
    if (peek() === '^') { pos++; b **= power(); }
    return b;
  };
  const unary = () => (peek() === '+' ? (pos++, unary()) : peek() === '-' ? (pos++, -unary()) : primary());
  const primary = () => {
    if (peek() === '(') {
      pos++;
      const v = expr();
      if (peek() !== ')') return NaN;
      pos++;
      return v;
    }
    const start = pos;
    let dots = 0;
    while (pos < s.length && ((s[pos] >= '0' && s[pos] <= '9') || s[pos] === '.')) {
      if (s[pos] === '.') dots++;
      pos++;
    }
    return pos === start || dots > 1 ? NaN : Number(s.slice(start, pos));
  };
  const res = expr();
  if (pos !== s.length || !Number.isFinite(res)) return null;
  return String(Math.abs(res) < 1e12 ? Number(res.toPrecision(12)) : res);
}

export function validSearchTemplate(value) {
  try {
    const u = new URL(value.replaceAll('{query}', 'test'));
    return value.includes('{query}') && u.protocol === 'https:' && !u.username && !u.password;
  } catch { return false; }
}

const lock = (fn) => (navigator.locks ? navigator.locks.request(KEY, fn) : fn());
const sanitize = (v) => ({
  enabled: v?.enabled === true,
  history: Array.isArray(v?.history) ? v.history.filter((x) => typeof x === 'string' && x.length <= 2048).slice(0, 30) : [],
});
const readHistory = async () => sanitize((await chrome.storage.local.get(KEY))[KEY]);

async function updateHistory(fn) {
  await lock(async () => {
    const next = await readHistory();
    fn(next);
    await chrome.storage.local.set({ [KEY]: next });
    localHistory = next;
    emit('search-settings');
  });
}

export const isSearchHistoryEnabled = () => localHistory.enabled && !chrome.extension?.inIncognitoContext;
export const getHistoryEnabledRaw = () => localHistory.enabled;

export async function setSearchHistoryEnabled(enabled) {
  await updateHistory((s) => { s.enabled = !!enabled; if (!enabled) s.history = []; });
}

export async function clearSearchHistory() {
  await updateHistory((s) => { s.history = []; });
}

export async function loadSearchSettings(useInitial = false) {
  try {
    localHistory = useInitial && initialSearchStore !== null ? sanitize(initialSearchStore) : await readHistory();
    emit('search-settings');
  } catch { /* 存储不可用时保持默认关闭 */ }
}

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes[KEY]) loadSearchSettings(false);
});

export function recentSearches(query) {
  if (!isSearchHistoryEnabled()) return [];
  const q = query.toLowerCase();
  return localHistory.history.filter((x) => x.toLowerCase().includes(q) && x !== query).slice(0, 6);
}

export async function deleteSearch(query) {
  await updateHistory((s) => { s.history = s.history.filter((x) => x !== query); });
}

export async function runSearch(query, { newTab = false, active = true, templateOverride = null } = {}) {
  query = query.trim();
  if (!query) return;
  try {
    if (isSearchHistoryEnabled()) {
      await updateHistory((s) => {
        if (s.enabled && !chrome.extension?.inIncognitoContext) {
          s.history = [query.slice(0, 2048), ...s.history.filter((x) => x !== query)].slice(0, 30);
        }
      });
    }
  } catch { /* 存储失败绝不能阻止搜索 */ }

  const template = templateOverride
    || SEARCH_ENGINES[state.prefs.searchEngine]
    || (state.prefs.searchEngine === 'custom' && state.prefs.searchCustom);
  if (template && validSearchTemplate(template)) {
    return openUrl(template.replaceAll('{query}', encodeURIComponent(query)), { newTab, active });
  }
  return searchWeb(query, { newTab });
}
