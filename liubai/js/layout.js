// 布局系统：首帧按「可见性与缩放 → 内容渲染 → 批量定位 → postLayout」严格时序执行，彻底消除次帧高度与位置跳动。

import { state, save, local, saveLocal, defaultLayout } from './store.js';
import { h, mount, svg, clamp, on, emit, track, ensureChromeCss } from './dom.js';
import { t } from './i18n.js';
import { menu, closeMenu, control, prompt, toast } from './ui.js';
import { scheduleInk } from './wallpaper.js';

const root = document.documentElement;
const stage = document.getElementById('stage');
const layer = document.getElementById('layer');
const SNAP = 6;
const defs = {}; // id → { el, title, anchor, constrainWidth, boxResize, render, postLayout, options }
const ids = () => Object.keys(defs);
const titleOf = (def) => (typeof def.title === 'function' ? def.title() : def.title);
const rectOf = (id) => defs[id].el.getBoundingClientRect();
const snapPx = (v) => `${Math.round(v * devicePixelRatio) / devicePixelRatio}px`;

let editing = false;
let selected = null;
let history = [];
let cursor = 0;
let ui = null;

export const isEditing = () => editing;

/** 注册组件。def: { el, title, anchor?: 'top', constrainWidth?: boolean, boxResize?: {minW,maxW,minH,maxH}, render(), postLayout?(), options(block, update) } */
export function register(id, def) {
  defs[id] = def;
  def.el.classList.add('block');
  def.el.dataset.id = id;
  stage.append(def.el);
  sizer.observe(def.el);
}

function applyCoords(id, rect) {
  const { el, anchor, constrainWidth } = defs[id];
  const block = state.layout[id];
  let left = block.x * innerWidth - rect.width / 2;
  let top = block.y * innerHeight - (anchor === 'top' ? 0 : rect.height / 2);
  if (constrainWidth) left = clamp(left, 8, Math.max(8, innerWidth - rect.width - 8));
  else left = clamp(left, 8 - rect.width * .25, Math.max(8, innerWidth - rect.width * .75 - 8));
  top = clamp(top, 8, Math.max(8, innerHeight - Math.min(rect.height, innerHeight - 16) - 8));
  el.style.left = snapPx(left);
  el.style.top = snapPx(top);
}

function position(id) {
  if (!state.layout[id]?.visible) return;
  applyCoords(id, defs[id].el.getBoundingClientRect());
}

function place(id) {
  const { el } = defs[id];
  const block = state.layout[id];
  el.hidden = !block.visible;
  el.style.setProperty('--s', block.scale);
  if (block.visible) {
    position(id);
    defs[id].postLayout?.();
  }
}

/** 批量读写：统一写入可见性与缩放 → 统一读矩形 → 统一写坐标 → postLayout 一次精确避让。 */
function placeAll(debouncedInk = false) {
  const visible = [];
  for (const id of ids()) {
    const { el } = defs[id];
    const block = state.layout[id];
    el.hidden = !block.visible;
    el.style.setProperty('--s', block.scale);
    if (block.visible) visible.push(id);
  }
  const rects = visible.map((id) => [id, defs[id].el.getBoundingClientRect()]);
  for (const [id, rect] of rects) applyCoords(id, rect);
  for (const id of visible) defs[id].postLayout?.();
  frame();
  scheduleInk(debouncedInk);
}

const sizer = new ResizeObserver((entries) => {
  const targets = entries.map((entry) => entry.target.dataset.id).filter((id) => state?.layout?.[id]?.visible);
  if (!targets.length) return;
  const rects = targets.map((id) => [id, defs[id].el.getBoundingClientRect()]);
  for (const [id, rect] of rects) applyCoords(id, rect);
  frame();
});

const syncPixel = () => root.style.setProperty('--dpx', `${1 / devicePixelRatio}px`);
syncPixel();
addEventListener('resize', () => { syncPixel(); placeAll(true); });
on('tone', () => scheduleInk(false));
on('layout', () => scheduleInk(false));

// 编辑模式下，组件只能被选中和拖动：拦下点击、右键和键盘焦点
for (const type of ['click', 'auxclick', 'dblclick', 'contextmenu']) {
  stage.addEventListener(type, (e) => { if (editing) { e.preventDefault(); e.stopPropagation(); } }, true);
}
stage.addEventListener('focusin', (e) => { if (editing) e.target.blur(); });

/** 按当前状态重绘全部组件（首帧即 100% 精确位置与避让高度，零次帧跳变）。 */
export function renderAll() {
  for (const id of ids()) {
    const block = state.layout[id];
    defs[id].el.hidden = !block.visible;
    defs[id].el.style.setProperty('--s', block.scale);
  }
  for (const id of ids()) defs[id].render();
  placeAll(false);
  if (!editing) return;
  if (selected && !state.layout[selected].visible) selected = null;
  inspect();
  frame();
  syncToolbar();
}

// ───────── 历史记录 ─────────
function commit() {
  const snap = JSON.stringify(state.layout);
  if (snap !== history[cursor]) {
    history.length = ++cursor;
    history.push(snap);
  }
  save(true);
  syncToolbar();
  emit('layout');
}

function travel(step) {
  if (!history[cursor + step]) return;
  cursor += step;
  state.layout = JSON.parse(history[cursor]);
  save(true);
  renderAll();
  emit('layout');
}

/** 套用一套纯视觉布局预设；所有功能偏好完全保留。 */
export function applyLayout(next) {
  const base = defaultLayout();
  for (const id of Object.keys(base)) {
    state.layout[id] = { ...base[id], ...next[id] };
    if (defs[id]?.boxResize) state.layout[id].scale = 1;
  }
  selected = null;
  renderAll();
  if (editing) commit();
  else { save(true); emit('layout'); }
}

// ───────── 进入 / 退出 ─────────
export function enterEdit(selectId) {
  ensureChromeCss();
  if (!editing) {
    editing = true;
    root.classList.remove('focus-mode');
    closeMenu();
    document.activeElement?.blur?.();
    root.classList.add('editing');
    history = [JSON.stringify(state.layout)];
    cursor = 0;
    buildChrome();
    if (!local.hinted) {
      local.hinted = true;
      saveLocal('hinted');
      toast(t('拖动以移动 · 拖动控制点缩放 · 按 Esc 完成', 'Drag to move · Drag handles to resize · Esc to finish'), 4200);
    }
  }
  select(selectId || null);
}

export function exitEdit() {
  if (!editing) return;
  editing = false;
  selected = null;
  closeMenu();
  root.classList.remove('editing', 'moving', 'tuning');
  for (const el of Object.values(ui)) el.remove();
  ui = null;
  removeEventListener('keydown', onKey);
}

function select(id) {
  selected = id;
  inspect();
  dock();
  frame();
}

// ───────── 编辑界面 ─────────
function buildChrome() {
  const button = (text, onclick, cls) => h('button', { class: cls, text, onclick });
  const undo = h('button', { class: 'icon', title: t('撤销', 'Undo'), 'aria-label': t('撤销', 'Undo'), onclick: () => travel(-1) }, svg('undo'));
  const redo = h('button', { class: 'icon', title: t('重做', 'Redo'), 'aria-label': t('重做', 'Redo'), onclick: () => travel(1) }, svg('redo'));
  const sel = h('div', { class: 'sel', hidden: true }, ...Array.from({ length: 8 }, () => h('i')));
  for (const handle of sel.children) handle.addEventListener('pointerdown', startScale);
  const insp = h('div', { class: 'insp panel', hidden: true });
  insp.addEventListener('pointerdown', (e) => {
    if (e.target.type !== 'range') return;
    root.classList.add('tuning');
    track(() => {}, () => root.classList.remove('tuning'));
  });
  ui = {
    toolbar: h('div', { class: 'toolbar panel' },
      button(t('组件', 'Widgets'), (e) => menu(componentItems, e.currentTarget)),
      button(t('布局', 'Layouts'), (e) => menu(layoutItems, e.currentTarget)),
      button(t('设置', 'Settings'), () => emit('settings', 'appearance')),
      h('span', { class: 'bar-sep' }), undo, redo,
      button(t('完成', 'Done'), exitEdit, 'done')),
    undo, redo, sel, insp,
    guideV: h('div', { class: 'guide v', hidden: true }),
    guideH: h('div', { class: 'guide h', hidden: true }),
    gapA: h('div', { class: 'guide gap', hidden: true }),
    gapB: h('div', { class: 'guide gap', hidden: true }),
  };
  layer.append(ui.toolbar, sel, insp, ui.guideV, ui.guideH, ui.gapA, ui.gapB);
  addEventListener('keydown', onKey);
  syncToolbar();
}

function syncToolbar() {
  if (!ui) return;
  ui.undo.disabled = cursor === 0;
  ui.redo.disabled = cursor >= history.length - 1;
}

const componentItems = () => ids().map((id) => ({
  label: titleOf(defs[id]),
  checked: state.layout[id].visible,
  keep: true,
  onClick: () => {
    const block = state.layout[id];
    block.visible = !block.visible;
    defs[id].render();
    place(id);
    select(block.visible ? id : selected === id ? null : selected);
    commit();
  },
}));

const copyLayout = () => JSON.parse(JSON.stringify(state.layout));
const layoutItems = () => [
  {
    label: t('保存当前布局', 'Save current layout'),
    onClick: () => prompt({
      title: t('保存布局', 'Save Layout'),
      value: t(`布局 ${state.layouts.length + 1}`, `Layout ${state.layouts.length + 1}`),
      label: t('保存', 'Save'),
      onSubmit: (name) => {
        state.layouts.push({ name, layout: copyLayout() });
        save(true);
        toast(t(`已保存「${name}」`, `Saved “${name}”`));
      },
    }),
  },
  state.layouts.length && '-',
  ...state.layouts.map((item) => ({
    label: item.name,
    items: [
      { label: t('套用', 'Apply'), onClick: () => applyLayout(item.layout) },
      { label: t('用当前布局覆盖', 'Overwrite with current'), onClick: () => { item.layout = copyLayout(); save(true); toast(t(`已更新「${item.name}」`, `Updated “${item.name}”`)); } },
      { label: t('删除', 'Delete'), danger: true, onClick: () => { state.layouts = state.layouts.filter((s) => s !== item); save(true); } },
    ],
  })),
  '-',
  {
    label: t('恢复默认布局', 'Reset to default layout'),
    onClick: () => applyLayout({
      weather: { visible: state.layout.weather.visible },
      note: { visible: state.layout.note.visible },
    }),
  },
];

/** 供全局右键菜单一步切换已保存布局预设。 */
export function quickLayoutItems() {
  if (!state.layouts.length) return null;
  return {
    label: t('切换布局', 'Switch Layout'),
    items: [
      ...state.layouts.map((item) => ({
        label: item.name,
        onClick: () => { applyLayout(item.layout); toast(t(`已切换至「${item.name}」`, `Switched to “${item.name}”`)); },
      })),
      '-',
      {
        label: t('恢复默认布局', 'Reset to default'),
        onClick: () => applyLayout({
          weather: { visible: state.layout.weather.visible },
          note: { visible: state.layout.note.visible },
        }),
      },
    ],
  };
}

/** 重建属性面板的内容。面板的位置由 dock() 决定，调节过程中保持不动。 */
function inspect() {
  ui.insp.hidden = !selected;
  if (!selected) return;
  const def = defs[selected];
  const block = state.layout[selected];
  const move = (final = true) => { place(selected); frame(); if (final) commit(); else save(); };
  const update = (final = true) => {
    def.render();
    ui.insp.classList.toggle('fixed-position-options', selected === 'links' && block.arrangement === 'fixed');
    move(final);
  };
  ui.insp.classList.toggle('fixed-position-options', selected === 'links' && block.arrangement === 'fixed');
  const scale = { key: 'scale', label: t('整体缩放', 'Scale'), min: .4, max: 3, step: .01, format: (v) => `${Math.round(v * 100)}%` };
  mount(ui.insp,
    h('div', { class: 'insp-head' }, h('b', { text: titleOf(def) }), h('button', { class: 'link-btn', text: t('隐藏', 'Hide'), onclick: hideSelected })),
    ...def.options(block, update).filter(Boolean).map((item) => {
      if (item instanceof Node) return item;
      const target = item.target || block;
      const handler = item.target ? (final) => { def.render(); if (final) save(true); } : update;
      return control(target, item, handler);
    }),
    !def.boxResize && control(block, scale, move),
  );
}

/** 属性面板停靠在离选中组件较远的一侧。 */
function dock() {
  if (!selected || !ui) return;
  const r = rectOf(selected);
  ui.insp.dataset.side = innerWidth - r.right >= r.left ? 'right' : 'left';
}

/** 让选中框贴合选中的组件。 */
function frame(cachedRect = null) {
  if (!ui) return;
  ui.sel.hidden = !selected;
  if (!selected) return;
  ui.sel.dataset.kind = selected;
  ui.sel.dataset.resizable = defs[selected].boxResize ? 'box' : 'scale';
  const r = cachedRect || rectOf(selected);
  const pad = 10;
  Object.assign(ui.sel.style, {
    left: `${r.left - pad}px`, top: `${r.top - pad}px`,
    width: `${r.width + pad * 2}px`, height: `${r.height + pad * 2}px`,
  });
}

function hideSelected() {
  state.layout[selected].visible = false;
  place(selected);
  select(null);
  commit();
}

// ───────── 拖动、吸附与等距 ─────────
function showGuides(x, y, gaps = []) {
  ui.guideV.hidden = x == null;
  ui.guideH.hidden = y == null;
  if (x != null) ui.guideV.style.left = `${Math.round(x)}px`;
  if (y != null) ui.guideH.style.top = `${Math.round(y)}px`;
  [ui.gapA, ui.gapB].forEach((el, i) => {
    el.hidden = !gaps[i];
    if (gaps[i]) Object.assign(el.style, { left: `${gaps[i].x}px`, top: `${gaps[i].from}px`, height: `${gaps[i].to - gaps[i].from}px` });
  });
}

function nearest(points, targets) {
  let best = null;
  for (const p of points) {
    for (const t of targets) {
      const d = t - p;
      if (Math.abs(d) <= SNAP && (!best || Math.abs(d) < Math.abs(best.d))) best = { d, at: t };
    }
  }
  return best;
}

function equalGap(r, others) {
  const column = others.filter((o) => o.left < r.right && o.right > r.left);
  const above = column.filter((o) => o.bottom <= r.top + SNAP).sort((a, b) => b.bottom - a.bottom);
  const below = column.filter((o) => o.top >= r.bottom - SNAP).sort((a, b) => a.top - b.top);
  const x = Math.round(r.left + r.width / 2);
  const options = [];
  if (above[0] && below[0]) {
    const top = (above[0].bottom + below[0].top - r.height) / 2;
    options.push({ top, gaps: [{ x, from: above[0].bottom, to: top }, { x, from: top + r.height, to: below[0].top }] });
  }
  if (above[1]) {
    const top = above[0].bottom + above[0].top - above[1].bottom;
    options.push({ top, gaps: [{ x, from: above[1].bottom, to: above[0].top }, { x, from: above[0].bottom, to: top }] });
  }
  if (below[1]) {
    const top = below[0].top - (below[1].top - below[0].bottom) - r.height;
    options.push({ top, gaps: [{ x, from: top + r.height, to: below[0].top }, { x, from: below[0].bottom, to: below[1].top }] });
  }
  return options.find((o) => Math.abs(o.top - r.top) <= SNAP && o.gaps.every((g) => g.to > g.from)) || null;
}

export function onStagePointerDown(e) {
  if (!editing || e.button !== 0) return;
  const el = e.target.closest('.block');
  if (!el) { select(null); return; }
  e.preventDefault();
  const id = el.dataset.id;
  if (id !== selected) select(id);

  const block = state.layout[id];
  const start = { x: block.x, y: block.y };
  const r = el.getBoundingClientRect();
  const others = ids().filter((other) => other !== id && state.layout[other].visible).map(rectOf);
  const margin = Math.round(Math.min(innerWidth, innerHeight) * .045);
  const xs = [innerWidth / 2, margin, innerWidth - margin, ...others.flatMap((o) => [o.left, o.left + o.width / 2, o.right])];
  const ys = [innerHeight / 2, margin, innerHeight - margin, ...others.flatMap((o) => [o.top, o.top + o.height / 2, o.bottom])];
  let moved = false;
  const editor = ui;

  track((ev) => {
    if (ui !== editor) return;
    let dx = ev.clientX - e.clientX;
    let dy = ev.clientY - e.clientY;
    if (!moved && Math.hypot(dx, dy) < 3) return;
    moved = true;
    root.classList.add('moving');
    let guideX = null;
    let guideY = null;
    let gaps = [];
    if (!ev.altKey) {
      const sx = nearest([r.left + dx, r.left + r.width / 2 + dx, r.right + dx], xs);
      if (sx) { dx += sx.d; guideX = sx.at; }
      const sy = nearest([r.top + dy, r.top + r.height / 2 + dy, r.bottom + dy], ys);
      if (sy) { dy += sy.d; guideY = sy.at; } else {
        const now = new DOMRect(r.left + dx, r.top + dy, r.width, r.height);
        const equal = equalGap(now, others);
        if (equal) { dy += equal.top - now.top; gaps = equal.gaps; }
      }
    }
    block.x = clamp(start.x + dx / innerWidth, 0, 1);
    block.y = clamp(start.y + dy / innerHeight, 0, 1);
    place(id);
    frame();
    showGuides(guideX, guideY, gaps);
  }, () => {
    if (ui !== editor) return;
    root.classList.remove('moving');
    showGuides();
    if (!moved) return;
    dock();
    commit();
  });
}

function startScale(e) {
  if (e.button !== 0) return;
  e.preventDefault();
  e.stopPropagation();
  const id = selected;
  const def = defs[id];
  const block = state.layout[id];
  const r = rectOf(id);
  const ax = r.left + r.width / 2;
  const ay = def.anchor === 'top' ? r.top : r.top + r.height / 2;
  const d0 = Math.hypot(e.clientX - ax, e.clientY - ay) || 1;
  const s0 = block.scale;
  const handle = [...ui.sel.children].indexOf(e.target);
  const unit = parseFloat(getComputedStyle(def.el).fontSize);
  const box = def.boxResize;
  const minH = box ? Math.min(box.minH, Math.max(1.8, Math.round((r.height / unit) * 100) / 100)) : 0;
  const editor = ui;
  let moved = false;

  track((ev) => {
    if (ui !== editor) return;
    const dx = ev.clientX - e.clientX;
    const dy = ev.clientY - e.clientY;
    if (!moved && Math.hypot(dx, dy) < 2) return;
    moved = true;
    if (box) {
      const left = [0, 2, 4].includes(handle);
      const top = [0, 1, 6].includes(handle);
      if (handle < 6) {
        const available = left ? r.right - 8 : innerWidth - 8 - r.left;
        const maximum = Math.min(box.maxW * unit, innerWidth - 32, available);
        const w = clamp(r.width + (left ? -dx : dx), Math.min(box.minW * unit, maximum), maximum);
        block.width = Math.round(clamp(w / unit, box.minW, box.maxW) * 100) / 100;
        block.x = clamp((left ? r.right - w / 2 : r.left + w / 2) / innerWidth, 0, 1);
      }
      if (handle < 4 || handle >= 6) {
        const maximum = Math.min(box.maxH * unit, top ? r.bottom - 8 : innerHeight - 8 - r.top);
        const h = clamp(r.height + (top ? -dy : dy), Math.min(minH * unit, maximum), maximum);
        block.height = Math.round(clamp(h / unit, minH, box.maxH) * 100) / 100;
        block.y = def.anchor === 'top'
          ? clamp((top ? r.bottom - h : r.top) / innerHeight, 0, 1)
          : clamp((top ? r.bottom - h / 2 : r.top + h / 2) / innerHeight, 0, 1);
      }
      def.render();
      place(id);
      const now = rectOf(id);
      frame(now);
      ui.sel.dataset.size = `${Math.round(now.width)} × ${Math.round(now.height)}`;
      return;
    }
    let s = clamp(s0 * Math.hypot(ev.clientX - ax, ev.clientY - ay) / d0, .4, 3);
    if (!ev.altKey && Math.abs(s - 1) < .04) s = 1;
    block.scale = Math.round(s * 100) / 100;
    place(id);
    frame();
  }, () => {
    if (ui !== editor) return;
    delete ui.sel.dataset.size;
    if (!moved) return;
    dock();
    inspect();
    commit();
  });
}

function onKey(e) {
  if (e.isComposing || e.target.closest?.('input, textarea, select, [contenteditable], .scrim:not(.closing), .menu:not(.closing)')) return;
  const mod = e.ctrlKey || e.metaKey;
  const key = e.key.toLowerCase();
  if (mod && (key === 'z' || key === 'y')) { e.preventDefault(); travel(key === 'y' || e.shiftKey ? 1 : -1); return; }
  if (e.key === 'Escape') { if (selected) select(null); else exitEdit(); return; }
  if (!selected) return;
  if (e.key === 'Delete') { hideSelected(); return; }
  const dir = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
  if (!dir) return;
  e.preventDefault();
  const step = e.shiftKey ? 10 : 1;
  const block = state.layout[selected];
  block.x = clamp(block.x + dir[0] * step / innerWidth, 0, 1);
  block.y = clamp(block.y + dir[1] * step / innerHeight, 0, 1);
  place(selected);
  frame();
  commit();
}
