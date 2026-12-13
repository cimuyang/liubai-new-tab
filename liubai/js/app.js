// 入口：并行启动、零阻塞首帧挂载、组装组件并绑定全局交互。
// 设置中心、导入导出、链接编辑器、必应壁纸与城市表均按需懒加载。

import { load, state, local, onExternalChange, autoBackup } from './store.js';
import { loadSearchSettings } from './search-settings.js';
import { on, track, today, normalizeUrl } from './dom.js';
import { setLocale, t } from './i18n.js';
import { menu, toast } from './ui.js';
import { register, renderAll, enterEdit, exitEdit, isEditing, onStagePointerDown, quickLayoutItems } from './layout.js';
import { createClock, createDate, createSearch, createWeather, createNote } from './blocks.js';
import { createLinks } from './links.js';
import { initAppearance, applyAppearance } from './wallpaper.js';
import { primeIcons } from './icons.js';

const { loadFailed } = await load();
loadSearchSettings(true);
initAppearance();

const root = document.documentElement;
const stage = document.getElementById('stage');
const search = createSearch();
const links = createLinks();

// 并行预热当前分组图标缓存，不阻塞时钟、搜索框和键盘输入的即时可用
const iconWarmup = primeIcons(state.groups[local.active]?.links || []).catch(() => {});

register('clock', createClock());
register('date', createDate());
register('weather', createWeather());
register('links', links.links);
register('tabs', links.tabs);
register('note', createNote());
register('search', search); // 最后注册，搜索建议浮在其他组件之上
renderAll();
iconWarmup.then(() => links.loadIcons());
if (loadFailed) toast(t('暂时无法读取本地设置，请重新打开标签页再试', 'Unable to read local settings. Try reopening the tab.'));

const openSettings = async (arg = 'appearance') => {
  const mod = await import('./settings.js');
  if (typeof arg === 'object' && arg) mod.openSettings(arg.tab || 'appearance', arg.section || null);
  else mod.openSettings(arg);
};

// ───────── 模块间事件 ─────────
on('settings', openSettings);
on('appearance', () => openSettings('appearance'));
on('bookmarks', async () => (await import('./data.js')).importBookmarks());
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

// 双击空白处切换「留白专注」模式：柔和淡出干扰，只留壁纸、时间与便笺
stage.addEventListener('dblclick', (e) => {
  if (isEditing() || e.target !== stage || document.querySelector('.scrim, .menu')) return;
  root.classList.toggle('focus-mode');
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
  || document.querySelector('.scrim, .menu');
const groupKeys = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 };

addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && root.classList.contains('focus-mode') && !document.querySelector('.scrim, .menu')) {
    root.classList.remove('focus-mode');
    return;
  }
  if (e.defaultPrevented || e.isComposing || hasControls(e.target)) return;
  // Alt + 1~9：速开当前分组前 9 个图标（含多址合集）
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
  returnTimer = setTimeout(() => links.loadIcons(true), 180);
}
document.addEventListener('visibilitychange', refreshOnReturn);
addEventListener('focus', refreshOnReturn);

document.addEventListener('dragstart', (e) => e.preventDefault());

// ───────── 空闲时的后台工作 ─────────
function idleWork() {
  const allLinks = state.groups.flatMap((g) => g.links);
  Promise.all([links.loadIcons(), primeIcons(allLinks)]).catch(() => {});
  if (!loadFailed) autoBackup().catch(() => {});
  if (state.appearance.bing === 'daily' && local.bingDay !== today()) {
    import('./bing.js').then((m) => m.dailyBing()).catch(() => {});
  }
}
if (window.requestIdleCallback) requestIdleCallback(idleWork, { timeout: 1200 });
else setTimeout(idleWork, 120);
