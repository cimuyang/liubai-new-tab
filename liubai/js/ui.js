// 界面基础件：菜单、对话框、提示、表单控件（按需注入 chrome.css，优雅退场过渡）。

import { h, svg, clamp, ensureChromeCss } from './dom.js';
import { t } from './i18n.js';

const layer = document.getElementById('layer');
const reduced = matchMedia('(prefers-reduced-motion: reduce)');

// ───────── 菜单 ─────────
let dismissMenu = null;
export function closeMenu(instant = false) { dismissMenu?.(instant); }

/**
 * 弹出菜单。
 * @param items 菜单项数组，或返回数组的函数（每次重绘时重新求值）。
 * @param at {x, y} 坐标，或作为锚点的元素。
 */
export function menu(items, at) {
  ensureChromeCss();
  closeMenu(true);
  const el = h('div', { class: 'menu panel', role: 'menu' });
  const previous = document.activeElement;
  const path = []; // 进入的子菜单层级
  let closed = false;

  const draw = (focusIndex = 0) => {
    let list = typeof items === 'function' ? items() : items;
    for (const step of path) list = list.find((it) => it?.label === step)?.items || [];
    el.replaceChildren();
    if (path.length) {
      el.append(
        h('button', { class: 'menu-item', dataset: { back: '1' }, onclick: () => { path.pop(); draw(0); } },
          svg('back'), h('span', { class: 'menu-label', text: path.at(-1) })),
        h('div', { class: 'menu-sep' }),
      );
    }
    const buttons = [];
    for (const it of list) {
      if (!it) continue;
      if (it === '-') { el.append(h('div', { class: 'menu-sep' })); continue; }
      const idx = buttons.length + (path.length ? 1 : 0);
      const leading = it.icon
        ? h('span', { class: 'menu-icon' }, it.icon)
        : h('span', { class: 'menu-check' }, it.checked && svg('check'));
      const btn = h('button', {
        class: `menu-item${it.danger ? ' danger' : ''}`,
        onclick: () => {
          if (it.items) { path.push(it.label); draw(0); return; }
          if (!it.keep) close();
          it.onClick();
          if (it.keep) draw(idx);
        },
      },
      leading,
      h('span', { class: 'menu-label', text: it.label }),
      it.meta && h('span', { class: 'menu-meta', text: it.meta }),
      it.items && svg('chevron'));
      if (it.items) btn.dataset.sub = it.label;
      buttons.push(btn);
      el.append(btn);
    }
    const allButtons = [...el.querySelectorAll('button')];
    for (const button of allButtons) button.setAttribute('role', 'menuitem');
    (allButtons[clamp(focusIndex, 0, Math.max(0, allButtons.length - 1))] || allButtons[0])?.focus({ preventScroll: true });

    let { x, y } = at;
    if (at instanceof Element) {
      const r = at.getBoundingClientRect();
      x = r.left;
      y = r.bottom + 8;
    }
    const maxX = Math.max(8, innerWidth - el.offsetWidth - 8);
    const maxY = Math.max(8, innerHeight - el.offsetHeight - 8);
    el.style.left = `${clamp(x, 8, maxX)}px`;
    el.style.top = `${clamp(y, 8, maxY)}px`;
  };

  const onDown = (e) => { if (!el.contains(e.target)) close(); };
  const onKey = (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      if (path.length) { path.pop(); draw(0); return; }
      close();
      previous?.focus?.({ preventScroll: true });
      return;
    }
    if (e.key === 'ArrowRight' && document.activeElement?.dataset?.sub) {
      e.preventDefault();
      e.stopPropagation();
      path.push(document.activeElement.dataset.sub);
      draw(0);
      return;
    }
    if (e.key === 'ArrowLeft' && path.length) {
      e.preventDefault();
      e.stopPropagation();
      path.pop();
      draw(0);
      return;
    }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return;
    e.preventDefault();
    e.stopPropagation();
    const btns = [...el.querySelectorAll('button')];
    if (!btns.length) return;
    const index = btns.indexOf(document.activeElement);
    const next = e.key === 'Home' ? 0 : e.key === 'End' ? btns.length - 1
      : (index + (e.key === 'ArrowDown' ? 1 : -1) + btns.length) % btns.length;
    btns[next]?.focus();
  };
  function close(instant = false) {
    if (closed) return;
    closed = true;
    removeEventListener('pointerdown', onDown, true);
    removeEventListener('keydown', onKey, true);
    removeEventListener('blur', close);
    removeEventListener('resize', close);
    if (dismissMenu === close) dismissMenu = null;
    if (instant || reduced.matches) { el.remove(); return; }
    el.classList.add('closing');
    setTimeout(() => el.remove(), 115);
  }
  dismissMenu = close;

  layer.append(el);
  draw(0);
  addEventListener('pointerdown', onDown, true);
  addEventListener('keydown', onKey, true);
  addEventListener('blur', close);
  addEventListener('resize', close);
}

// ───────── 对话框 ─────────
const dialogs = [];
let dialogId = 0;
/**
 * @param opts { title, note, body: Node[], actions: [{ label, primary, danger, onClick(close) }], onClose, focusTarget }
 */
export function sheet({ title, note, body = [], actions = [], onClose, focusTarget = null }) {
  ensureChromeCss();
  closeMenu(true);
  const previous = document.activeElement;
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    const pos = dialogs.indexOf(scrim);
    if (pos >= 0) dialogs.splice(pos, 1);
    removeEventListener('keydown', onKey, true);
    onClose?.();
    if (reduced.matches) scrim.remove();
    else {
      scrim.classList.add('closing');
      setTimeout(() => scrim.remove(), 125);
    }
    if (previous?.isConnected && (!dialogs.length || dialogs.at(-1).contains(previous))) previous.focus({ preventScroll: true });
    else if (dialogs.length) dialogs.at(-1).querySelector('.sheet')?.focus({ preventScroll: true });
  };
  const buttons = actions.map((a) => h('button', {
    class: `btn${a.primary ? ' primary' : ''}${a.danger ? ' danger' : ''}`,
    text: a.label,
    onclick: () => (a.onClick ? a.onClick(close) : close()),
  }));
  const primary = buttons[actions.findIndex((a) => a.primary)];
  const heading = `sheet-title-${++dialogId}`;
  const box = h('div', { class: 'sheet panel', role: 'dialog', tabIndex: -1, 'aria-modal': 'true', 'aria-labelledby': heading },
    h('h2', { id: heading, text: title }),
    note && h('p', { class: 'note', text: note }),
    h('div', { class: 'sheet-body' }, body),
    h('div', { class: 'sheet-actions' }, buttons));
  const scrim = h('div', { class: 'scrim', onpointerdown: (e) => { if (e.target === scrim) close(); } }, box);

  function onKey(e) {
    if (dialogs.at(-1) !== scrim || e.isComposing) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopImmediatePropagation();
      close();
    } else if (e.key === 'Tab') {
      const items = [...box.querySelectorAll('button, input, select, textarea, summary, [tabindex="0"]')]
        .filter((item) => !item.disabled && item.getClientRects().length);
      const first = items[0] || box;
      const last = items.at(-1) || box;
      if (!items.includes(document.activeElement) || (e.shiftKey ? document.activeElement === first : document.activeElement === last)) {
        e.preventDefault();
        (e.shiftKey ? last : first).focus();
      }
    } else if (e.key === 'Enter' && primary && !primary.disabled && box.contains(e.target)
      && e.target.matches('input.input:not([type]), input[type="text"], input[type="url"]')) {
      e.preventDefault();
      primary.click();
    }
  }
  addEventListener('keydown', onKey, true);
  dialogs.push(scrim);
  layer.append(scrim);
  const target = (typeof focusTarget === 'function' ? focusTarget() : focusTarget)
    || box.querySelector('input.input:not([hidden])') || primary || buttons[0] || box;
  target.focus({ preventScroll: true });
  return { close, primary };
}

export function confirm({ title, note, label = t('确定', 'Confirm'), danger = false, onConfirm }) {
  sheet({
    title, note,
    actions: [{ label: t('取消', 'Cancel') }, { label, primary: !danger, danger, onClick: (close) => { close(); onConfirm(); } }],
  });
}

/** 输入一行文字。 */
export function prompt({ title, value = '', label = t('确定', 'OK'), onSubmit }) {
  const input = h('input', { class: 'input', value, spellcheck: false });
  sheet({
    title,
    body: [input],
    focusTarget: input,
    actions: [{ label: t('取消', 'Cancel') }, { label, primary: true, onClick: (close) => { const v = input.value.trim(); if (v) { close(); onSubmit(v); } } }],
  });
  input.select();
}

// ───────── 提示 ─────────
let toastEl = null;
let toastTimer = 0;

/** @param action 可选的操作按钮 { label, onClick }，例如「撤销」 */
export function toast(text, ms = 2600, action = null) {
  ensureChromeCss();
  clearTimeout(toastTimer);
  toastEl?.remove();
  const el = toastEl = h('div', { class: 'toast panel', role: 'status', 'aria-live': 'polite' },
    h('span', { class: 'toast-text', text }),
    action && h('button', {
      class: 'link-btn',
      text: action.label,
      onclick: () => { clearTimeout(toastTimer); el.remove(); if (toastEl === el) toastEl = null; action.onClick(); },
    }));
  const dismiss = () => {
    el.classList.add('out');
    setTimeout(() => { el.remove(); if (toastEl === el) toastEl = null; }, 260);
  };
  const arm = (delay = ms) => { clearTimeout(toastTimer); toastTimer = setTimeout(dismiss, delay); };
  el.addEventListener('pointerenter', () => clearTimeout(toastTimer));
  el.addEventListener('pointerleave', () => arm(Math.min(ms, 1400)));
  el.addEventListener('focusin', () => clearTimeout(toastTimer));
  el.addEventListener('focusout', () => arm(Math.min(ms, 1400)));
  layer.append(el);
  arm();
}

// ───────── 表单控件 ─────────
export const field = (label, input) => h('label', { class: 'field' }, h('span', { text: label }), input);

/**
 * 绑定到 obj[key] 的控件，按参数自动选择形态：
 * 有 options 是分段选择，有 max 是滑块，否则是开关。
 */
export function control(obj, { key, label, options, min, max, step = 1, format = String }, change) {
  const name = label && h('span', { class: 'row-label', text: label });
  if (options) {
    const seg = h('div', { class: 'seg', role: 'group', 'aria-label': label }, options.map(([value, text]) => h('button', {
      class: value === obj[key] ? 'on' : '',
      'aria-pressed': String(value === obj[key]),
      text,
      onclick: (e) => {
        for (const b of seg.children) {
          const active = b === e.currentTarget;
          b.classList.toggle('on', active);
          b.setAttribute('aria-pressed', String(active));
        }
        obj[key] = value;
        change(true);
      },
    })));
    return h('div', { class: 'row' }, name, seg);
  }
  if (max == null) {
    const input = h('input', { type: 'checkbox', class: 'switch', checked: !!obj[key] });
    input.addEventListener('change', () => { obj[key] = input.checked; change(true); });
    name?.classList.add('grow');
    return h('label', { class: 'row' }, name, input);
  }
  const out = h('span', { class: 'row-value', text: format(obj[key]) });
  const input = h('input', { type: 'range', 'aria-label': label, min, max, step, value: obj[key] });
  const paint = () => {
    const span = max - min || 1;
    input.style.setProperty('--p', `${clamp(((input.value - min) / span) * 100, 0, 100)}%`);
  };
  input.addEventListener('input', () => { obj[key] = +input.value; paint(); out.textContent = format(obj[key]); change(false); });
  input.addEventListener('change', () => change(true));
  paint();
  return h('div', { class: 'row' }, name, input, out);
}
