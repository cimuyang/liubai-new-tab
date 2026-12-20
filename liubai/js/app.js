// 入口：并行启动（存储 + 图标缓存同帧就绪）、原子首帧显现、按需懒加载。

import { load, state, local, saveLocal, onExternalChange, autoBackup } from './store.js';
import { loadSearchSettings } from './search-settings.js';
import { on, track, today, normalizeUrl, ensureChromeCss } from './dom.js';
import { setLocale, t } from './i18n.js';
import { menu, toast } from './ui.js';
import { register, renderAll, enterEdit, exitEdit, isEditing, onStagePointerDown, quickLayoutItems } from './layout.js';
import { createClock, createDate, createSearch, createWeather, createNote } from './blocks.js';
import { createLinks } from './links.js';
import { initAppearance, applyAppearance } from './wallpaper.js';
import { primeIcons, hasAllCached, saveIconSnapshot } from './icons.js';

const boot = window.__LIUBAI_BOOT__;
const bootT0 = boot?.t0 ?? performance.now();

// 立即启动当前分组图标缓存预热，与 chrome.storage.local.get 并行
const earlyIcons = Array.isArray(boot?.activeIcons) && boot.activeIcons.length
  ? primeIcons(boot.activeIcons.map((url) => ({ url }))).catch(() => {})
  : null;

const { loadFailed } = await load();
loadSearchSettings(true);
initAppearance();

const root = document.documentElement;
const stage = document.getElementById('stage');
const search = createSearch();
const links = createLinks();

// 若快照已完整覆盖当前分组，直接 0ms 渲染；否则等待 IndexedDB 预热（上限 300ms）
const activeLinks = state.groups[local.active]?.links || [];
const iconWarmup = primeIcons(activeLinks).catch(() => {});
const snapshotComplete = hasAllCached(activeLinks);
if (!snapshotComplete) {
  await Promise.race([iconWarmup, new Promise((r) => setTimeout(r, 300))]);
}

register('clock', createClock());
register('date', createDate());
register('weather', createWeather());
register('links', links.links);
register('tabs', links.tabs);
register('note', createNote());
register('search', search); // 最后注册，搜索建议浮在其他组件之上
renderAll();

// 等可见图标解码完再原子显现 #stage（上限 250ms），避免空底色块先闪一帧
const tileImgs = [...stage.querySelectorAll('.tile-icon img, .stack-cell img')];
if (tileImgs.length) {
  await Promise.race([
    Promise.all(tileImgs.map((img) => img.decode().catch(() => {}))),
    new Promise((r) => setTimeout(r, 250)),
  ]);
}

// 原子首帧显现：热启动（<45ms）0ms 瞬现，冷启动（>=45ms）160ms 克制呼吸淡入
const elapsed = performance.now() - bootT0;
stage.classList.add('ready');
if (elapsed >= 45) stage.classList.add('reveal');

delete window.__LIUBAI_BOOT__;
ensureChromeCss();
if (!snapshotComplete) {
  iconWarmup
    .then(() => links.loadIcons())
    .then(() => saveIconSnapshot(state.groups[local.active]?.links || []))
    .catch(() => {});
}
if (loadFailed) toast(t('暂时无法读取本地设置，请重新打开标签页再试', 'Unable to read local settings. Try reopening the tab.'));

const openSettings = async (arg = 'appearance') => {
  ensureChromeCss();
  const mod = await import('./settings.js');
  if (typeof arg === 'object' && arg) mod.openSettings(arg.tab || 'appearance', arg.section || null);
  else mod.openSettings(arg);
};

// ───────── 模块间事件 ─────────
on('settings', openSettings);
on('appearance', () => openSettings('appearance'));
on('bookmarks', async () => { ensureChromeCss(); (await import('./data.js')).importBookmarks(); });
on('edit', enterEdit);
on('prefs', () => { setLocale(state.prefs.language); renderAll(); });
on('notice', toast);
on('save-issue', ({ draft, conflict }) => {
  toast(
    conflict
      ? t('另一标签页先修改了同一项。本页有改动未保存。', 'Another tab updated the same item. Changes on this tab were not saved.')
      : t('无法保存到浏览器存储。本页仍保留改动。', 'Could not save to browser storage. Changes remain on this tab.'),
    9000,
    { label: t('导出改动', 'Export changes'), onClick: async () => (await import('./data.js')).exportBackup(draft) },
  );
});

/** state 被整体替换（恢复备份、导入、其他标签页的改动）后，全部重绘。 */
function reload() {
  setLocale(state.prefs.language);
  links.reset();
  applyAppearance();
  renderAll();
  requestAnimationFrame(() => links.loadIcons());
}
on('data', reload);
onExternalChange(() => { exitEdit(); reload(); });

// ───────── 全局交互 ─────────
document.addEventListener('contextmenu', (e) => {
  if (e.target.closest('input, textarea')) return; // 输入框保留系统菜单（粘贴等）
  e.preventDefault();
  if (!stage.contains(e.target)) return;
  const layoutSwitch = quickLayoutItems();
  menu([
    { label: t('添加链接', 'Add Link'), onClick: () => links.addLink() },
    '-',
    { label: t('编辑布局', 'Edit Layout'), onClick: () => enterEdit(e.target.closest('.block')?.dataset.id) },
    layoutSwitch,
    { label: t('设置', 'Settings'), onClick: () => openSettings('appearance') },
  ].filter(Boolean), { x: e.clientX, y: e.clientY });
});

stage.addEventListener('pointerdown', (e) => {
  onStagePointerDown(e);
  // 长按空白处进入编辑模式；期间移动或松开则取消
  if (isEditing() || e.button !== 0 || e.target !== stage) return;
  const timer = setTimeout(() => { cancel(); enterEdit(); }, 550);
  const cancel = track((ev) => { if (Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) > 6) cancel(); }, () => clearTimeout(timer));
});

// 双击空白处切换「留白专注」模式：首次进入给一次温和提示，之后静默
stage.addEventListener('dblclick', (e) => {
  if (isEditing() || e.target !== stage || document.querySelector('.scrim:not(.closing), .menu:not(.closing)')) return;
  const on = root.classList.toggle('focus-mode');
  if (on && !local.focusHinted) {
    local.focusHinted = true;
    saveLocal('focusHinted');
    toast(t('已进入留白专注 · 双击空白处或按 Esc 返回', 'Focus mode · Double-click blank space or press Esc to exit'), 2400);
  }
});

// 从浏览器地址栏直接拖拽网址到空白处，自动弹出预填好的「添加链接」
stage.addEventListener('dragover', (e) => {
  if (isEditing() || links.dragging()) return;
  if (e.dataTransfer?.types?.some((type) => type === 'text/uri-list' || type === 'text/plain')) {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
  }
});
stage.addEventListener('drop', (e) => {
  if (isEditing() || links.dragging()) return;
  const uriList = e.dataTransfer?.getData('text/uri-list') || '';
  const plain = e.dataTransfer?.getData('text/plain') || '';
  const raw = (uriList.split(/\r?\n/).find((line) => line && !line.startsWith('#')) || plain).trim();
  const url = normalizeUrl(raw);
  if (!url) return;
  e.preventDefault();
  links.addLink({ url });
});

const hasControls = (target) => links.dragging() || isEditing() || target.closest?.('input, textarea, select, [contenteditable]')
  || document.querySelector('.scrim:not(.closing), .menu:not(.closing)');
const groupKeys = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 };

addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && root.classList.contains('focus-mode') && !document.querySelector('.scrim:not(.closing), .menu:not(.closing)')) {
    root.classList.remove('focus-mode');
    return;
  }
  // Alt + , 或 Ctrl/Cmd + , 快速打开设置中心
  if (e.key === ',' && (e.altKey || e.ctrlKey || e.metaKey) && !e.shiftKey && !document.querySelector('.scrim:not(.closing)')) {
    if (!e.target.closest?.('input, textarea, select, [contenteditable]')) {
      e.preventDefault();
      openSettings('appearance');
      return;
    }
  }
  if (e.defaultPrevented || e.isComposing || hasControls(e.target)) return;
  // Alt + 1~9：速开当前分组前 9 个图标（按视觉顺序，含多址合集）
  if (e.altKey && !e.ctrlKey && !e.metaKey && /^Digit[1-9]$/.test(e.code)) {
    const idx = Number(e.code.slice(5)) - 1;
    if (links.launchIndex(idx, e)) e.preventDefault();
    return;
  }
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (Object.hasOwn(groupKeys, e.key)) {
    if (!e.repeat && links.step(groupKeys[e.key])) e.preventDefault();
    return;
  }
  if (e.key === '/' && state.layout.search.visible) {
    e.preventDefault();
    root.classList.remove('focus-mode');
    search.input.focus();
    return;
  }
  if (((e.key.length === 1 && e.key !== ' ') || e.key === 'Process') && state.layout.search.visible) {
    root.classList.remove('focus-mode');
    search.input.focus();
  }
});

let wheelAt = 0;
let wheelTravel = 0;
let wheelUsed = false;
document.addEventListener('wheel', (e) => {
  if (e.defaultPrevented || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey || hasControls(e.target)
    || root.classList.contains('focus-mode')
    || document.activeElement?.matches('input, textarea, select, [contenteditable]')
    || Math.abs(e.deltaX) >= Math.abs(e.deltaY) || !links.wheelAllowed(e.target)) return;
  const now = performance.now();
  if (now - wheelAt > 180) { wheelTravel = 0; wheelUsed = false; }
  wheelAt = now;
  if (e.cancelable) e.preventDefault();
  if (wheelUsed) return;
  const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? innerHeight : 1;
  const movement = e.deltaY * unit;
  if (Math.sign(movement) !== Math.sign(wheelTravel)) wheelTravel = 0;
  wheelTravel += movement;
  if (Math.abs(wheelTravel) >= 36) wheelUsed = links.step(Math.sign(wheelTravel));
}, { passive: false });

let returnTimer;
function refreshOnReturn() {
  if (document.hidden) return;
  clearTimeout(returnTimer);
  returnTimer = setTimeout(() => {
    const run = () => { if (!document.hidden) links.loadIcons(true); };
    if (window.requestIdleCallback) requestIdleCallback(run, { timeout: 2500 });
    else setTimeout(run, 120);
  }, 600);
}
document.addEventListener('visibilitychange', refreshOnReturn);
addEventListener('focus', refreshOnReturn);

document.addEventListener('dragstart', (e) => e.preventDefault());

// ───────── 空闲时的后台工作 ─────────
function idleWork() {
  ensureChromeCss(); // 空闲预热交互样式，首次打开菜单/设置 0ms 无闪
  const allLinks = state.groups.flatMap((g) => g.links);
  Promise.all([links.loadIcons(), primeIcons(allLinks)])
    .then(() => saveIconSnapshot(state.groups[local.active]?.links || []))
    .catch(() => {});
  if (!loadFailed) autoBackup().catch(() => {});
  if (state.appearance.bing === 'daily' && local.bingDay !== today()) {
    import('./bing.js').then((m) => m.dailyBing()).catch(() => {});
  }
}
if (window.requestIdleCallback) requestIdleCallback(idleWork, { timeout: 1200 });
else setTimeout(idleWork, 120);
