// 链接网格、多址合集（叠影瓷砖 + 拆分合集）与分组管理。
// 首帧 postLayout 精确避让、固定模式 Alt+1~9 视觉顺位、异步图标解码后再无闪替换。

import { state, save, local, saveLocal, isMultiLink, linkUrls, MAX_MULTI_URLS } from './store.js';
import { h, mount, svg, clamp, hostOf, openUrl, openUrls, copyText, uid, on, emit, ensureChromeCss } from './dom.js';
import { t } from './i18n.js';
import { menu, confirm, toast, control } from './ui.js';
import { iconKey, iconNode, refreshIcons, saveIconSnapshot } from './icons.js';
import { linkSlots, placeLink, saveSlots } from './link-positions.js';
import { bindLinkDrag } from './link-drag.js';

const EASE = 'cubic-bezier(.2, .8, .2, 1)';
const MULTI_CONFIRM_THRESHOLD = 8;
const ICON_PADS = {
  compact: { pct: '84%', letter: 1.15, scale: .84 },
  normal: { pct: '74%', letter: 1, scale: .74 },
  airy: { pct: '60%', letter: .82, scale: .6 },
};
const layer = document.getElementById('layer');
const reduced = matchMedia('(prefers-reduced-motion: reduce)');

/** 重排前后各记录一次位置，用动画补上位移（FLIP）。 */
function flip(nodes, mutate) {
  if (reduced.matches) { mutate(); return; }
  const before = new Map(nodes.map((n) => [n, n.getBoundingClientRect()]));
  mutate();
  for (const node of nodes) {
    const a = before.get(node);
    const b = node.getBoundingClientRect();
    if (a.left !== b.left || a.top !== b.top) {
      node.animate([{ transform: `translate(${a.left - b.left}px, ${a.top - b.top}px)` }, { transform: 'none' }], { id: 'flip', duration: 260, easing: EASE });
    }
  }
}

/** 分组标签拖拽排序（支持 Escape/失焦取消，且取消时绝不打乱末尾的 + 按钮位置）。 */
function bindTabSort(root, onSort) {
  root.addEventListener('pointerdown', (e) => {
    const el = e.target.closest('.tab');
    if (e.button !== 0 || !el || el.querySelector('input') || document.documentElement.classList.contains('editing')) return;
    const rect = el.getBoundingClientRect();
    const siblings = [...root.querySelectorAll('.tab')];
    const addBtn = root.querySelector('.tab-add');
    const events = new AbortController();
    const listen = { signal: events.signal, capture: true };
    let ghost = null;
    let lastSwap = 0;

    const finish = (commit) => {
      events.abort();
      if (!ghost) return;
      if (!commit || !el.isConnected) {
        if (el.isConnected) {
          for (const sibling of siblings) root.insertBefore(sibling, addBtn || null);
        }
        ghost.remove();
        el.classList.remove('drag-src');
        return;
      }
      const stop = (ev) => { ev.preventDefault(); ev.stopPropagation(); };
      addEventListener('click', stop, { capture: true, once: true });
      setTimeout(() => removeEventListener('click', stop, true), 0);

      const cleanup = () => { ghost.remove(); el.classList.remove('drag-src'); };
      const home = el.getBoundingClientRect();
      if (reduced.matches) cleanup();
      else ghost.animate([{ transform: ghost.style.transform }, { transform: `translate(${home.left}px, ${home.top}px)` }], { duration: 220, easing: EASE })
        .finished.then(cleanup, cleanup);
      onSort();
    };

    addEventListener('pointermove', (ev) => {
      if (ev.pointerId !== e.pointerId) return;
      if (!ghost) {
        if (Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < 6) return;
        ghost = el.cloneNode(true);
        ghost.classList.add('ghost');
        Object.assign(ghost.style, {
          left: '0', top: '0', fontSize: getComputedStyle(el).fontSize, width: `${rect.width}px`,
        });
        layer.append(ghost);
        el.classList.add('drag-src');
      }
      ghost.style.transform = `translate(${rect.left + ev.clientX - e.clientX}px, ${rect.top + ev.clientY - e.clientY}px) scale(1.06)`;
      const under = document.elementFromPoint(ev.clientX, ev.clientY);
      const over = under?.closest('.tab');
      if (over && over !== el && over.parentNode === root && !over.getAnimations().some((a) => a.id === 'flip') && performance.now() - lastSwap > 120) {
        lastSwap = performance.now();
        flip([...root.querySelectorAll('.tab')], () => {
          if (el.compareDocumentPosition(over) & Node.DOCUMENT_POSITION_FOLLOWING) over.after(el);
          else over.before(el);
        });
      }
    }, listen);
    addEventListener('pointerup', (ev) => { if (ev.pointerId === e.pointerId) finish(true); }, listen);
    addEventListener('pointercancel', (ev) => { if (ev.pointerId === e.pointerId) finish(false); }, listen);
    addEventListener('blur', (ev) => { if (ev.target === window) finish(false); }, listen);
    addEventListener('keydown', (ev) => {
      if (ev.key !== 'Escape' || !ghost) return;
      ev.preventDefault();
      ev.stopImmediatePropagation();
      finish(false);
    }, listen);
  });
}

/** 异步图标更新时先解码新图再 180ms 交叉淡入替换 DOM，彻底消除替换瞬间闪白。 */
function swapIconNode(tileEl, link) {
  const next = iconNode(link);
  const imgs = [...next.querySelectorAll('img')];
  const apply = () => {
    if (!tileEl.isConnected || tileEl.link !== link) return;
    const oldBox = tileEl.querySelector('.tile-icon');
    if (!oldBox) return;
    if (reduced.matches) { oldBox.replaceWith(next); return; }
    if (oldBox.parentElement?.classList.contains('tile-icon-wrap')) {
      next.style.cssText += ';position:absolute;inset:0;z-index:3;opacity:0';
    } else {
      next.style.cssText += `;position:absolute;left:${oldBox.offsetLeft}px;top:${oldBox.offsetTop}px;z-index:3;opacity:0`;
    }
    oldBox.after(next);
    const cleanup = () => {
      next.style.position = '';
      next.style.inset = '';
      next.style.left = '';
      next.style.top = '';
      next.style.zIndex = '';
      next.style.opacity = '';
      if (oldBox.isConnected) oldBox.remove();
    };
    const anim = next.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 180, easing: EASE });
    anim.finished.then(cleanup, cleanup);
  };
  if (!imgs.length) { apply(); return; }
  Promise.all(imgs.map((img) => img.decode().catch(() => {}))).then(apply);
}

export function createLinks() {
  const el = h('div', { class: 'links' });
  const tabsEl = h('div', { class: 'tabs', role: 'group', 'aria-label': t('链接分组', 'Link groups') });
  const pill = h('span', { class: 'tab-pill' });
  const scrollPositions = new WeakMap();
  let grid;
  let iconTimer;
  let snapTimer;
  let previewGroup;
  const fixed = () => state.layout.links.arrangement === 'fixed';

  const scheduleSnapshot = () => {
    clearTimeout(snapTimer);
    snapTimer = setTimeout(() => {
      const run = () => saveIconSnapshot(current()?.links || []).catch(() => {});
      if (window.requestIdleCallback) requestIdleCallback(run, { timeout: 1500 });
      else run();
    }, 400);
  };

  const current = () => previewGroup || state.groups[local.active];
  const tabs = () => [...tabsEl.querySelectorAll('.tab')];
  const changed = () => { save(true); render(); renderTabs(); scheduleIcons(); scheduleSnapshot(); };
  const setActive = (index) => { local.active = index; saveLocal('active'); };

  const allLinks = () => state.groups.flatMap((group) => group.links);
  const padConfig = () => ICON_PADS[state.layout.links.iconPad] || ICON_PADS.normal;
  const targetPixels = () => (el.querySelector('.tile-icon')?.offsetWidth || 64) * padConfig().scale * devicePixelRatio;

  const openEditor = async (link = null, prefill = null) => {
    ensureChromeCss();
    const mod = await import('./link-editor.js');
    mod.editLink(link, { current, fixed, allLinks, targetPixels, changed, prefill });
  };

  function launchMulti(urls, title, opts) {
    if (urls.length >= MULTI_CONFIRM_THRESHOLD) {
      confirm({
        title: t(`打开「${title}」中的 ${urls.length} 个网页？`, `Open ${urls.length} pages in “${title}”?`),
        note: t('将在浏览器中依次打开这些页面。', 'These pages will open sequentially in your browser.'),
        label: t(`打开全部 (${urls.length})`, `Open all (${urls.length})`),
        onConfirm: () => openUrls(urls, opts),
      });
      return;
    }
    openUrls(urls, opts);
  }

  function launchLink(link, { newTab = state.prefs.newTab, active = true } = {}) {
    if (isMultiLink(link)) launchMulti(link.urls, link.name || t('多开合集', 'URL Stack'), { newTab, active });
    else openUrl(link.url, { newTab, active });
  }

  // ───────── 网格 ─────────
  function tile(link) {
    const multi = isMultiLink(link);
    const name = link.name || hostOf(link.url) || link.url;
    const tooltip = multi ? t(`${name} · ${link.urls.length} 个网页`, `${name} · ${link.urls.length} URLs`) : name;
    const iconWrap = multi ? h('span', { class: 'tile-icon-wrap' }, iconNode(link)) : iconNode(link);
    return Object.assign(h('a', {
      class: multi ? 'tile is-stack' : 'tile',
      href: link.url,
      title: tooltip,
      rel: 'noopener',
      'aria-label': tooltip,
    }, iconWrap, h('span', { class: 'tile-name', text: name })), { link });
  }

  function emptyState() {
    const first = state.groups.every((g) => !g.links.length);
    return h('div', { class: 'empty' },
      h('span', { text: first ? t('从这里开始', 'Start here') : t('这个分组还没有链接', 'No links in this group yet') }),
      h('div', { class: 'empty-actions' },
        h('button', { class: 'quiet', text: t('添加链接', 'Add Link'), onclick: () => openEditor() }),
        first && h('button', { class: 'quiet', text: t('从收藏夹导入', 'Import Bookmarks'), onclick: () => emit('bookmarks') })),
      first && h('span', { text: t('长按空白处或点击右键，可以调整布局', 'Long-press or right-click blank space to customize layout') }));
  }

  function render() {
    local.active = clamp(local.active, 0, state.groups.length - 1);
    const group = current();
    const position = grid?.group === group
      ? { top: el.scrollTop, left: el.scrollLeft }
      : scrollPositions.get(group) || { top: 0, left: 0 };
    if (grid?.group !== group || grid.fixed !== fixed()) {
      if (grid?.group) scrollPositions.set(grid.group, { top: el.scrollTop, left: el.scrollLeft });
      grid = Object.assign(h('div', { class: group.links.length ? 'grid' : 'grid is-empty' },
        group.links.length ? group.links.map(tile) : emptyState()), { group, fixed: fixed() });
      mount(el, grid);
    } else {
      const nodes = new Map([...grid.querySelectorAll('.tile')].map((node) => [node.link, node]));
      const links = new Set(group.links);
      for (const [link, node] of nodes) if (!links.has(link)) node.remove();
      grid.classList.toggle('is-empty', !group.links.length);
      if (group.links.length) {
        grid.querySelector('.empty')?.remove();
        group.links.forEach((link, index) => {
          const node = nodes.get(link) || tile(link);
          if (grid.children[index] !== node) grid.insertBefore(node, grid.children[index] || null);
        });
      } else if (!grid.firstChild) grid.append(emptyState());
      else if (grid.querySelector('.empty')) grid.replaceChildren(emptyState());
    }
    const b = state.layout.links;
    const pad = padConfig();
    el.style.setProperty('--gap', b.gap);
    el.style.setProperty('--radius', b.radius);
    el.style.setProperty('--align', b.align);
    el.style.setProperty('--icon', pad.pct);
    el.style.setProperty('--letter', pad.letter);
    grid.style.setProperty('--cols', b.columns);
    grid.classList.toggle('fixed-grid', fixed());
    el.classList.toggle('fixed-links', fixed());
    if (fixed()) {
      const slots = linkSlots(group.links);
      let lastRow = 1;
      for (const a of grid.querySelectorAll('.tile')) {
        const slot = slots.get(a.link);
        const row = Math.floor(slot / b.columns) + 1;
        a.style.gridRowStart = row;
        a.style.gridColumnStart = slot % b.columns + 1;
        lastRow = Math.max(lastRow, row);
      }
      grid.style.setProperty('--rows', lastRow);
    }
    el.classList.toggle('no-labels', !b.labels);
    el.classList.toggle('solid-icons', b.iconBackground === 'solid');
    for (const a of el.querySelectorAll('.tile')) a.target = state.prefs.newTab && !isMultiLink(a.link) ? '_blank' : '';
    if (el.style.top) fit();
    el.scrollTop = position.top;
    el.scrollLeft = position.left;
    updateScroll();
  }

  function fit() {
    if (el.hidden || !grid) return;
    const { columns, gap } = state.layout.links;
    const em = parseFloat(getComputedStyle(el).fontSize);
    const width = Math.max(1, Math.floor(((innerWidth - 24) / em - 2 + gap * .62) / (5.2 + gap * .62)));
    if (!fixed()) grid.style.setProperty('--cols', Math.min(columns, width));
    const r = el.getBoundingClientRect();
    let limit = innerHeight - 12;
    for (const other of document.querySelectorAll('.block:not([hidden])')) {
      const o = other.getBoundingClientRect();
      if (other !== el && o.top > r.top + 40 && o.left < r.right && o.right > r.left) limit = Math.min(limit, o.top - 14);
    }
    const height = `${Math.max(80, limit - r.top)}px`;
    if (el.style.maxHeight !== height) el.style.maxHeight = height;
    updateScroll();
  }
  new ResizeObserver(fit).observe(el);
  addEventListener('resize', () => { fit(); scheduleIcons(); });
  on('layout', () => { fit(); scheduleIcons(); });

  function updateScroll() {
    el.classList.toggle('scrolls', el.scrollTop + el.clientHeight + 1 < el.scrollHeight);
  }

  async function loadIcons(revisit = false) {
    if (el.hidden) return;
    const area = el.getBoundingClientRect();
    const visible = [];
    for (const node of el.querySelectorAll('.tile')) {
      const rect = node.getBoundingClientRect();
      if (rect.bottom >= area.top && rect.top <= area.bottom + rect.height
        && rect.right >= area.left && rect.left <= area.right) visible.push(node.link);
    }
    await refreshIcons(visible, { pixels: targetPixels(), revisit, knownLinks: allLinks() });
  }

  function scheduleIcons(revisit = false) {
    clearTimeout(iconTimer);
    iconTimer = setTimeout(() => loadIcons(revisit), 110);
  }

  el.addEventListener('scroll', () => {
    if (grid?.group) scrollPositions.set(grid.group, { top: el.scrollTop, left: el.scrollLeft });
    updateScroll();
    scheduleIcons();
  }, { passive: true });
  on('icon', (key) => {
    let touched = false;
    for (const a of el.querySelectorAll('.tile')) {
      if (!a.link.icon && linkUrls(a.link).some((u) => iconKey(u.url) === key)) {
        swapIconNode(a, a.link);
        touched = true;
      }
    }
    if (touched) scheduleSnapshot();
  });

  // ───────── 分组 ─────────
  function renderTabs() {
    tabsEl.setAttribute('aria-label', t('链接分组', 'Link groups'));
    tabsEl.dataset.surface = state.layout.tabs.surface;
    const existing = tabs();
    if (existing.length === state.groups.length
      && existing.every((tab, i) => tab.group === state.groups[i] && tab.textContent === tab.group.name && !tab.querySelector('input'))) {
      if (tabsEl.style.top) syncPill();
      return;
    }
    mount(tabsEl, pill,
      state.groups.map((group) => Object.assign(h('button', { class: 'tab', text: group.name }), { group })),
      h('button', { class: 'tab-add', 'aria-label': t('新建分组', 'New group'), onclick: addGroup }, svg('plus')));
    if (tabsEl.style.top) syncPill();
  }

  function syncPill() {
    let active;
    for (const tab of tabs()) {
      const selected = tab.group === current();
      tab.classList.toggle('on', selected);
      tab.setAttribute('aria-pressed', String(selected));
      if (selected) active = tab;
    }
    if (!active) return;
    pill.style.transform = `translateX(${active.offsetLeft}px)`;
    pill.style.width = `${active.offsetWidth}px`;
    if (active.offsetLeft < tabsEl.scrollLeft) tabsEl.scrollLeft = active.offsetLeft;
    else if (active.offsetLeft + active.offsetWidth > tabsEl.scrollLeft + tabsEl.clientWidth) {
      tabsEl.scrollLeft = active.offsetLeft + active.offsetWidth - tabsEl.clientWidth;
    }
  }
  new ResizeObserver(syncPill).observe(tabsEl);
  requestAnimationFrame(() => requestAnimationFrame(() => tabsEl.classList.add('ready')));

  function activate(index, dir = Math.sign(index - local.active)) {
    if (index === local.active || !state.groups[index]) return false;
    const focusTab = tabsEl.contains(document.activeElement) && document.activeElement.matches('.tab');
    setActive(index);
    render();
    syncPill();
    if (focusTab) tabs().find((tab) => tab.group === current())?.focus({ preventScroll: true });
    if (!reduced.matches) {
      grid.animate([{ opacity: .85, transform: `translateX(${dir * .45}em)` }, {}], { duration: 170, easing: EASE });
    }
    scheduleIcons();
    scheduleSnapshot();
    return true;
  }

  function addGroup() {
    state.groups.push({ id: uid('g'), name: t('新分组', 'New Group'), links: [] });
    setActive(state.groups.length - 1);
    changed();
    if (state.layout.tabs.visible) rename(current());
  }

  function rename(group) {
    const tab = tabs().find((item) => item.group === group);
    if (!tab) return;
    const input = h('input', { value: group.name, maxLength: 64, spellcheck: false });
    let finished = false;
    const done = (keep) => {
      if (finished) return;
      finished = true;
      const next = keep ? input.value.trim() : '';
      if (next && next !== group.name) {
        group.name = next;
        changed();
      } else {
        renderTabs();
      }
    };
    input.addEventListener('blur', () => done(true));
    input.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.isComposing) return;
      if (e.key === 'Enter') done(true);
      if (e.key === 'Escape') done(false);
    });
    mount(tab, input);
    syncPill();
    input.select();
  }

  function removeGroup(group) {
    if (state.groups.length === 1) { toast(t('至少保留一个分组', 'Keep at least one group')); return; }
    const run = () => {
      const active = current();
      state.groups = state.groups.filter((g) => g !== group);
      setActive(Math.max(0, state.groups.indexOf(active)));
      changed();
    };
    if (!group.links.length) run();
    else confirm({
      title: t(`删除「${group.name}」？`, `Delete “${group.name}”?`),
      note: t(`其中的 ${group.links.length} 个链接也会一并删除。`, `Its ${group.links.length} link(s) will also be removed.`),
      label: t('删除', 'Delete'),
      danger: true,
      onConfirm: run,
    });
  }

  function removeLink(link, group) {
    const groupId = group.id;
    const index = group.links.indexOf(link);
    if (fixed() || group.links.some((item) => item.slot !== undefined)) saveSlots(group.links);
    group.links.splice(index, 1);
    changed();
    toast(t(`已删除「${link.name || hostOf(link.url)}」`, `Deleted “${link.name || hostOf(link.url)}”`), 5000, {
      label: t('撤销', 'Undo'),
      onClick: () => {
        const target = state.groups.find((g) => g === group || (groupId && g.id === groupId));
        if (!target) return;
        if (target.links.some((other) => other.slot === link.slot)) delete link.slot;
        target.links.splice(Math.min(index, target.links.length), 0, link);
        if (fixed()) saveSlots(target.links);
        changed();
      },
    });
  }

  function unpackStack(link, group) {
    if (!isMultiLink(link)) return;
    const groupId = group.id;
    const index = group.links.indexOf(link);
    if (index < 0) return;
    const snapshot = structuredClone(link);
    const expanded = link.urls.map((entry) => ({
      id: uid('l'),
      name: entry.name || '',
      url: entry.url,
    }));
    if (fixed() || group.links.some((item) => item.slot !== undefined)) saveSlots(group.links);
    if (link.slot !== undefined) expanded[0].slot = link.slot;
    group.links.splice(index, 1, ...expanded);
    if (fixed() || group.links.some((item) => item.slot !== undefined)) saveSlots(group.links);
    changed();
    toast(t(`已拆分为 ${expanded.length} 个独立链接`, `Unpacked into ${expanded.length} links`), 5000, {
      label: t('撤销', 'Undo'),
      onClick: () => {
        const target = state.groups.find((g) => g === group || (groupId && g.id === groupId));
        if (!target) return;
        const ids = new Set(expanded.map((item) => item.id));
        const firstIdx = target.links.findIndex((item) => ids.has(item.id));
        target.links = target.links.filter((item) => !ids.has(item.id));
        target.links.splice(firstIdx >= 0 ? firstIdx : Math.min(index, target.links.length), 0, snapshot);
        if (fixed()) saveSlots(target.links);
        changed();
      },
    });
  }

  function showTileMenu(link, group, at) {
    const multi = isMultiLink(link);
    const items = multi
      ? [
        ...link.urls.map((entry) => ({
          label: entry.name || hostOf(entry.url) || entry.url,
          meta: entry.name ? hostOf(entry.url) : '',
          icon: iconNode({ url: entry.url, name: entry.name || '' }, 'menu-site-icon'),
          onClick: () => openUrl(entry.url, { newTab: state.prefs.newTab }),
        })),
        '-',
        { label: t(`打开全部 (${link.urls.length})`, `Open all (${link.urls.length})`), onClick: () => launchMulti(link.urls, link.name || t('多开合集', 'URL Stack'), { newTab: state.prefs.newTab }) },
        { label: t('全部在新标签页打开', 'Open all in new tabs'), onClick: () => launchMulti(link.urls, link.name || t('多开合集', 'URL Stack'), { newTab: true, active: true }) },
        {
          label: t('复制全部网址', 'Copy all URLs'),
          onClick: async () => {
            const ok = await copyText(link.urls.map((u) => u.url).join('\n'));
            toast(ok ? t(`已复制 ${link.urls.length} 个网址`, `Copied ${link.urls.length} URLs`) : t('无法复制', 'Copy failed'));
          },
        },
        { label: t('拆分合集', 'Unpack stack'), onClick: () => unpackStack(link, group) },
        { label: t('编辑', 'Edit'), onClick: () => openEditor(link) },
        '-',
        { label: t('删除', 'Delete'), danger: true, onClick: () => removeLink(link, group) },
      ]
      : [
        { label: t('在新标签页打开', 'Open in new tab'), onClick: () => openUrl(link.url, { newTab: true, active: true }) },
        { label: t('在后台标签页打开', 'Open in background tab'), onClick: () => openUrl(link.url, { newTab: true, active: false }) },
        { label: t('编辑', 'Edit'), onClick: () => openEditor(link) },
        '-',
        { label: t('删除', 'Delete'), danger: true, onClick: () => removeLink(link, group) },
      ];
    menu(items, at);
  }

  // ───────── 事件 ─────────
  el.addEventListener('click', (e) => {
    const a = e.target.closest('.tile');
    if (!a) return;
    const { link } = a;
    if (isMultiLink(link)) {
      e.preventDefault();
      if (e.altKey) {
        showTileMenu(link, a.parentNode.group, { x: e.clientX, y: e.clientY });
        return;
      }
      const bg = e.ctrlKey || e.metaKey;
      launchMulti(link.urls, link.name || t('多开合集', 'URL Stack'), { newTab: state.prefs.newTab || bg || e.shiftKey, active: !bg });
      return;
    }
    if (!/^https?:/.test(link.url)) {
      e.preventDefault();
      const bg = e.ctrlKey || e.metaKey;
      openUrl(link.url, { newTab: state.prefs.newTab || bg || e.shiftKey, active: !bg });
    }
  });

  el.addEventListener('auxclick', (e) => {
    const a = e.target.closest('.tile');
    if (e.button !== 1 || !a) return;
    const { link } = a;
    if (isMultiLink(link)) {
      e.preventDefault();
      launchMulti(link.urls, link.name || t('多开合集', 'URL Stack'), { newTab: true, active: false });
    } else if (!/^https?:/.test(link.url)) {
      e.preventDefault();
      openUrl(link.url, { newTab: true, active: false });
    }
  });

  el.addEventListener('contextmenu', (e) => {
    const a = e.target.closest('.tile');
    if (!a) return;
    e.preventDefault();
    e.stopPropagation();
    showTileMenu(a.link, a.parentNode.group, { x: e.clientX, y: e.clientY });
  });

  tabsEl.addEventListener('click', (e) => {
    const tab = e.target.closest('.tab');
    if (tab && !drag.active()) activate(state.groups.indexOf(tab.group));
  });
  tabsEl.addEventListener('dblclick', (e) => {
    const tab = e.target.closest('.tab');
    if (tab && e.target.tagName !== 'INPUT') rename(tab.group);
  });
  tabsEl.addEventListener('contextmenu', (e) => {
    const tab = e.target.closest('.tab');
    if (!tab || e.target.tagName === 'INPUT') return;
    e.preventDefault();
    e.stopPropagation();
    const groupUrls = tab.group.links.flatMap((link) => linkUrls(link));
    menu([
      groupUrls.length >= 2 && {
        label: t(`打开本组全部 (${groupUrls.length})`, `Open all in group (${groupUrls.length})`),
        onClick: () => launchMulti(groupUrls, tab.group.name, { newTab: state.prefs.newTab }),
      },
      groupUrls.length >= 2 && '-',
      { label: t('重命名', 'Rename'), onClick: () => rename(tab.group) },
      { label: t('新建分组', 'New group'), onClick: addGroup },
      '-',
      { label: t('删除分组', 'Delete group'), danger: true, onClick: () => removeGroup(tab.group) },
    ], { x: e.clientX, y: e.clientY });
  });

  const drag = bindLinkDrag(el, {
    layer, current, fixed,
    hasGroup: (group) => state.groups.includes(group),
    layout: () => state.layout.links,
    preview: (group) => {
      el.classList.remove('drag-extend');
      previewGroup = group;
      render();
      syncPill();
      scheduleIcons();
    },
    drop: (link, from, to, destination) => {
      previewGroup = null;
      placeLink(link, from, to, destination, fixed());
      setActive(state.groups.indexOf(to));
      changed();
    },
    merge: (dragged, from, target, to) => {
      previewGroup = null;
      const merged = [...linkUrls(target), ...linkUrls(dragged)];
      const seen = new Set();
      const unique = merged.filter((u) => !seen.has(u.url) && seen.add(u.url)).slice(0, MAX_MULTI_URLS);
      if (unique.length < 2) { render(); return; }
      const fromId = from.id;
      const toId = to.id;
      const draggedIdx = from.links.indexOf(dragged);
      const targetIdx = to.links.indexOf(target);
      const prevTarget = structuredClone(target);
      const prevDragged = structuredClone(dragged);
      const nextTarget = {
        ...target,
        url: unique[0].url,
        urls: unique,
        name: target.name || hostOf(unique[0].url) || t('多开合集', 'URL Stack'),
      };
      to.links[targetIdx] = nextTarget;
      from.links.splice(draggedIdx, 1);
      setActive(state.groups.indexOf(to));
      changed();
      toast(
        t(`已合并为「${nextTarget.name}」（${unique.length} 个网址）`, `Merged into “${nextTarget.name}” (${unique.length} URLs)`),
        5000,
        {
          label: t('撤销', 'Undo'),
          onClick: () => {
            const gTo = state.groups.find((g) => g === to || g.id === toId);
            const gFrom = state.groups.find((g) => g === from || g.id === fromId);
            if (!gTo || !gFrom) return;
            const pos = gTo.links.findIndex((item) => item === nextTarget || (nextTarget.id && item.id === nextTarget.id));
            if (pos >= 0) gTo.links[pos] = prevTarget;
            gFrom.links.splice(Math.min(draggedIdx, gFrom.links.length), 0, prevDragged);
            changed();
          },
        },
      );
    },
  });

  bindTabSort(tabsEl, () => {
    const active = current();
    state.groups = tabs().map((tab) => tab.group);
    setActive(state.groups.indexOf(active));
    save(true);
    syncPill();
  });

  return {
    addLink: (prefill = null) => openEditor(null, prefill),
    reset: () => { drag.cancel(); grid = null; },
    dragging: drag.active,
    step: (delta) => {
      const count = state.groups.length;
      return count > 1 && activate((local.active + delta + count) % count, delta);
    },
    launchIndex: (index, e) => {
      const group = current();
      if (!group?.links?.length) return false;
      // 固定位置模式下按视觉 slot 顺序映射 Alt + 1~9
      const ordered = fixed()
        ? (() => { const slots = linkSlots(group.links); return [...group.links].sort((a, b) => slots.get(a) - slots.get(b)); })()
        : group.links;
      const link = ordered[index];
      if (!link) return false;
      const bg = !!(e && (e.ctrlKey || e.metaKey));
      launchLink(link, { newTab: state.prefs.newTab || bg || !!(e && e.shiftKey), active: !bg });
      return true;
    },
    wheelAllowed: (target) => state.prefs.tabsWheel && state.groups.length > 1
      && (!el.contains(target) || el.scrollHeight <= el.clientHeight + 1),
    loadIcons,
    links: {
      el, title: () => t('链接', 'Links'), anchor: 'top', constrainWidth: true, render,
      postLayout: fit,
      options: (b, update) => [
        { key: 'arrangement', label: t('排列方式', 'Layout'), options: [['auto', t('自动排列', 'Flow')], ['fixed', t('固定位置', 'Fixed Grid')]] },
        h('button', {
          class: 'btn fixed-only', text: t('整理当前分组空位', 'Compact empty slots'),
          onclick: () => {
            if (!fixed()) return;
            const group = current();
            const slots = linkSlots(group.links);
            [...group.links].sort((a, c) => slots.get(a) - slots.get(c)).forEach((link, slot) => { link.slot = slot; });
            changed();
          },
        }),
        { key: 'columns', label: t('每行', 'Columns'), min: 2, max: 14 },
        h('div', { class: 'auto-align' }, control(b, { key: 'align', label: t('对齐', 'Align'), options: [['left', t('左', 'Left')], ['center', t('中', 'Center')], ['right', t('右', 'Right')]] }, update)),
        { key: 'gap', label: t('间距', 'Spacing'), min: .4, max: 4, step: .05, format: (v) => v.toFixed(1) },
        { key: 'iconBackground', label: t('图标底色', 'Tile fill'), options: [['solid', t('主色填充', 'Solid')], ['glass', t('磨砂玻璃', 'Glass')]] },
        { key: 'iconPad', label: t('图标留白', 'Icon fit'), options: [['compact', t('紧凑', 'Tight')], ['normal', t('标准', 'Balanced')], ['airy', t('舒展', 'Airy')]] },
        { key: 'radius', label: t('圆角', 'Radius'), min: 0, max: 50, format: (v) => `${v}%` },
        { key: 'labels', label: t('显示名称', 'Show names') },
        h('div', { class: 'insp-foot' },
          h('button', { class: 'link-btn', text: t('链接偏好 ›', 'Link prefs ›'), onclick: () => emit('settings', { tab: 'prefs', section: 'general' }) }),
          h('button', { class: 'link-btn', text: t('查找高清图标 ›', 'HD Icons ›'), onclick: () => emit('settings', { tab: 'icons' }) })),
      ],
    },
    tabs: {
      el: tabsEl, title: () => t('分组', 'Groups'), constrainWidth: true, render: renderTabs,
      postLayout: syncPill,
      options: () => [
        { key: 'surface', label: t('样式', 'Style'), options: [['glass', t('毛玻璃', 'Glass')], ['plain', t('无底纯字', 'Minimal')]] },
        h('button', { class: 'link-btn insp-jump', text: t('分组交互偏好 ›', 'Group prefs ›'), onclick: () => emit('settings', { tab: 'prefs', section: 'general' }) }),
      ],
    },
  };
}
