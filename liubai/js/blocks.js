// 组件：时间（腕表级冒号光学居中）、日期、搜索（局部图标更新与合集去重）、天气（按需懒加载）、便笺（首帧精确高度）。

import { state, save, isMultiLink, linkUrls } from './store.js';
import { h, mount, svg, hostOf, normalizeUrl, openUrl, openUrls, copyText, emit, on } from './dom.js';
import { isEn, t } from './i18n.js';
import { control } from './ui.js';
import { iconKey, iconNode, refreshIcons } from './icons.js';
import {
  looksLikeUrl, parseShortcut, evaluateMath,
  recentSearches, deleteSearch, runSearch,
} from './search-settings.js';

const pad = (n) => String(n).padStart(2, '0');
const noteEl = (text) => h('p', { class: 'note', text });

/** 画一次，并在内容下一次变化的时刻再画。标签页不可见或组件隐藏时不绘制也不计时。 */
function ticking(id, draw, delay) {
  let timer = 0;
  const render = () => {
    clearTimeout(timer);
    if (!state.layout[id].visible || document.hidden) return;
    draw();
    timer = setTimeout(render, delay() + 4);
  };
  document.addEventListener('visibilitychange', () => { if (!document.hidden) render(); });
  return render;
}

// ───────── 时间 ─────────
export function createClock() {
  const ampm = h('small', { class: 'ampm' });
  const hh = h('span');
  const colon = h('span', { class: 'colon', text: ':' });
  const mm = h('span');
  const main = h('span', null, hh, colon, mm);
  const sec = h('small');
  const el = h('div', { class: 'clock' }, ampm, main, sec);

  const render = ticking('clock', () => {
    const b = state.layout.clock;
    const p = state.prefs;
    const now = new Date();
    const hours = p.hour24 ? pad(now.getHours()) : String(now.getHours() % 12 || 12);
    hh.textContent = hours;
    mm.textContent = pad(now.getMinutes());
    ampm.textContent = now.getHours() < 12 ? t('上午', 'AM') : t('下午', 'PM');
    ampm.hidden = p.hour24;
    el.classList.toggle('en-ampm', isEn());
    sec.textContent = pad(now.getSeconds());
    sec.hidden = !p.seconds;
    el.dataset.font = b.font;
    el.style.setProperty('--wght', b.weight);
  }, () => {
    const unit = state.prefs.seconds ? 1000 : 60000;
    return unit - Date.now() % unit;
  });

  return {
    el, title: () => t('时间', 'Clock'), render,
    options: () => [
      { key: 'font', label: t('字体', 'Font'), options: [['sans', t('现代', 'Sans')], ['serif', t('典雅', 'Serif')], ['mono', t('等宽', 'Mono')]] },
      { key: 'weight', label: t('字重', 'Weight'), options: [[200, t('轻盈', 'Light')], [400, t('常规', 'Regular')], [600, t('醒目', 'Bold')]] },
      h('button', { class: 'link-btn insp-jump', text: t('时间偏好 ›', 'Time preferences ›'), onclick: () => emit('settings', { tab: 'prefs', section: 'general' }) }),
    ],
  };
}

// ───────── 日期 ─────────
const WEEK_ZH = '日一二三四五六';
const WEEK_EN = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTH_EN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const LUNAR_DAYS = ['初一', '初二', '初三', '初四', '初五', '初六', '初七', '初八', '初九', '初十', '十一', '十二', '十三', '十四', '十五', '十六', '十七', '十八', '十九', '二十', '廿一', '廿二', '廿三', '廿四', '廿五', '廿六', '廿七', '廿八', '廿九', '三十'];
const lunarFormat = new Intl.DateTimeFormat('zh-CN-u-ca-chinese', { month: 'long', day: 'numeric' });

/** 农历日期，使用浏览器内置历法数据，无需联网。 */
function lunar(date) {
  const parts = Object.fromEntries(lunarFormat.formatToParts(date).map((p) => [p.type, p.value]));
  const num = parseInt(parts.day, 10);
  return (parts.month || '') + (LUNAR_DAYS[num - 1] || parts.day || '');
}

export function createDate() {
  const el = h('div', { class: 'date' });
  const render = ticking('date', () => {
    const b = state.layout.date;
    const now = new Date();
    const [y, m, d, dow] = [now.getFullYear(), now.getMonth() + 1, now.getDate(), now.getDay()];
    if (isEn()) {
      const mon = MONTH_EN[m - 1];
      const wk = WEEK_EN[dow];
      el.textContent = { full: `${wk}, ${mon} ${d}, ${y}`, short: `${m}/${d} ${wk}` }[b.format] || `${mon} ${d}, ${wk}`;
    } else {
      const w = WEEK_ZH[dow];
      const text = { full: `${y}年${m}月${d}日 星期${w}`, short: `${m}/${d} 周${w}` }[b.format] || `${m}月${d}日 星期${w}`;
      el.textContent = text + (b.lunar ? ` · ${lunar(now)}` : '');
    }
  }, () => new Date().setHours(24, 0, 0, 0) - Date.now());
  return {
    el, title: () => t('日期', 'Date'), render,
    options: () => {
      const now = new Date();
      const [y, m, d] = [now.getFullYear(), now.getMonth() + 1, now.getDate()];
      const mon = MONTH_EN[m - 1];
      return [
        {
          key: 'format',
          label: t('格式', 'Format'),
          options: isEn()
            ? [['long', `${mon} ${d}`], ['full', `${y}`], ['short', `${m}/${d}`]]
            : [['long', `${m}月${d}日`], ['full', `${y}年`], ['short', `${m}/${d}`]],
        },
        !isEn() && { key: 'lunar', label: '显示农历' },
      ];
    },
  };
}

// ───────── 搜索 ─────────
/** 在自己的链接与多址合集（及其子网址）中查找；去重并限制单合集子项数量，避免淹没主建议。 */
function matchLinks(query) {
  const q = query.toLowerCase();
  const hits = [];
  const seenUrls = new Set();
  for (const group of state.groups) {
    for (const link of group.links) {
      const name = (link.name || '').toLowerCase();
      if (isMultiLink(link)) {
        const prefix = name.startsWith(q);
        if (name.includes(q)) {
          hits.push({
            link,
            multi: true,
            label: link.name || t('多开合集', 'URL Stack'),
            hint: t(`打开全部 · ${link.urls.length} 个网址`, `Open all · ${link.urls.length} URLs`),
            prefix,
          });
        }
        let subCount = 0;
        for (const sub of link.urls) {
          if (subCount >= 2 || seenUrls.has(sub.url)) continue;
          const subName = (sub.name || '').toLowerCase();
          const host = hostOf(sub.url);
          const subPrefix = subName.startsWith(q) || host.startsWith(q);
          if (subName.includes(q) || host.includes(q)) {
            seenUrls.add(sub.url);
            subCount++;
            hits.push({
              link: { url: sub.url, name: sub.name || host },
              multi: false,
              label: sub.name || host,
              hint: `${link.name || t('合集', 'Stack')} · ${host}`,
              prefix: subPrefix,
            });
          }
        }
      } else {
        if (seenUrls.has(link.url)) continue;
        const host = hostOf(link.url);
        const prefix = name.startsWith(q) || host.startsWith(q);
        if (name.includes(q) || host.includes(q)) {
          seenUrls.add(link.url);
          hits.push({
            link,
            multi: false,
            label: link.name || host,
            hint: t('打开 · ', 'Open · ') + host,
            prefix,
          });
        }
      }
    }
  }
  return hits.sort((a, b) => Number(b.prefix) - Number(a.prefix)).slice(0, 5);
}

export function createSearch() {
  const input = h('input', { type: 'text', placeholder: t('搜索', 'Search'), spellcheck: false, autocomplete: 'off', 'aria-label': t('搜索', 'Search') });
  const list = h('div', { class: 'suggest', hidden: true, id: 'search-options', role: 'listbox' });
  input.setAttribute('role', 'combobox');
  input.setAttribute('aria-controls', 'search-options');
  input.setAttribute('aria-autocomplete', 'list');
  input.setAttribute('aria-expanded', 'false');
  const el = h('div', { class: 'search' }, h('label', { class: 'search-box' }, svg('search'), input), list);
  let rows = [];
  let active = 0;

  function dismiss() {
    rows = [];
    list.hidden = true;
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
  }

  function openOptions(e) {
    const bg = !!(e && (e.ctrlKey || e.metaKey || e.button === 1));
    const newTab = state.prefs.newTab || bg || !!(e && e.shiftKey);
    return { newTab, active: !bg };
  }

  function afterLaunch(opts) {
    dismiss();
    if (opts.newTab && opts.active) {
      input.value = '';
      input.blur();
    }
  }

  function suggest() {
    const text = input.value.trim();
    const recent = recentSearches(text);
    list.hidden = !text && !recent.length;
    if (list.hidden) { dismiss(); return; }

    const math = text ? evaluateMath(text) : null;
    const shortcut = text ? parseShortcut(text) : null;
    const hits = text && !shortcut ? matchLinks(text) : [];
    const url = !shortcut && !math && looksLikeUrl(text) && normalizeUrl(text);

    rows = [
      ...(math !== null ? [{
        label: `= ${math}`,
        hint: t('回车复制结果', 'Enter to copy'),
        icon: 'calc',
        run: async () => {
          const ok = await copyText(math);
          emit('notice', ok ? t(`已复制 ${math}`, `Copied ${math}`) : `${t('结果：', 'Result: ')}${math}`);
        },
      }] : []),
      ...(shortcut ? [{
        label: shortcut.query,
        badge: shortcut.label,
        hint: t('搜索', 'Search'),
        icon: 'search',
        run: (e) => {
          const opts = openOptions(e);
          runSearch(shortcut.query, { ...opts, templateOverride: shortcut.template });
          afterLaunch(opts);
        },
      }] : []),
      ...hits.map((hit) => ({
        link: hit.link,
        label: hit.label,
        hint: hit.hint,
        run: (e) => {
          const opts = openOptions(e);
          if (hit.multi) openUrls(linkUrls(hit.link), opts);
          else openUrl(hit.link.url, opts);
          afterLaunch(opts);
        },
      })),
      ...(text && !shortcut ? [url
        ? {
          label: text, hint: t('打开网址', 'Open URL'), icon: 'globe',
          run: (e) => { const opts = openOptions(e); openUrl(url, opts); afterLaunch(opts); },
        }
        : {
          label: text, hint: t('搜索', 'Search'), icon: 'search',
          run: (e) => { const opts = openOptions(e); runSearch(text, opts); afterLaunch(opts); },
        }] : []),
      ...recent.map((term) => ({
        term,
        label: term,
        hint: t('最近搜索', 'Recent'),
        icon: 'search',
        run: (e) => { const opts = openOptions(e); runSearch(term, opts); afterLaunch(opts); },
      })),
    ];

    if (math !== null || shortcut) active = 0;
    else active = hits[0]?.prefix ? 0 : hits.length;
    draw();
    refreshIcons(hits.flatMap((hit) => (hit.multi ? hit.link.urls.slice(0, 4) : [hit.link])));
  }

  function highlight() {
    [...list.children].forEach((node, i) => {
      node.classList.toggle('on', i === active);
      node.setAttribute('aria-selected', String(i === active));
    });
    if (rows.length) input.setAttribute('aria-activedescendant', 'search-option-' + active);
    else input.removeAttribute('aria-activedescendant');
  }

  function fitList() {
    if (list.hidden) return;
    const r = el.getBoundingClientRect();
    const below = innerHeight - r.bottom - 16;
    const up = below < Math.min(list.scrollHeight, 300) && r.top > below;
    list.classList.toggle('above', up);
    list.style.maxHeight = `${Math.max(40, up ? r.top - 16 : below)}px`;
  }
  addEventListener('resize', fitList);

  function draw() {
    mount(list, rows.map((row, i) => h('div', {
      class: `sg${i === active ? ' on' : ''}`, id: 'search-option-' + i, role: 'option',
      onpointerdown: (e) => e.preventDefault(),
      onclick: (e) => row.run(e),
      onauxclick: (e) => { if (e.button === 1) { e.preventDefault(); row.run(e); } },
      onpointermove: () => { if (active !== i) { active = i; highlight(); } },
    },
    row.link ? iconNode(row.link, 'sg-icon') : h('span', { class: 'sg-icon' }, svg(row.icon)),
    row.badge && h('span', { class: 'sg-badge', text: row.badge }),
    h('span', { class: 'sg-name', text: row.label }),
    h('span', { class: 'sg-hint', text: row.hint }),
    row.term && h('button', {
      class: 'history-remove', title: t('删除这条搜索记录', 'Remove search history item'),
      'aria-label': t('删除这条搜索记录', 'Remove search history item'), tabIndex: -1, text: '×',
      onclick: (e) => { e.stopPropagation(); deleteSearch(row.term).then(suggest).catch(() => emit('notice', t('删除失败', 'Delete failed'))); },
    }))));
    highlight();
    fitList();
    input.setAttribute('aria-expanded', String(!list.hidden));
  }

  on('search-settings', () => { if (document.activeElement === input) suggest(); else dismiss(); });
  input.addEventListener('input', suggest);
  input.addEventListener('focus', suggest);
  input.addEventListener('blur', dismiss);
  // 局部替换对应行的图标，绝不整表重绘导致闪动
  on('icon', (key) => {
    if (list.hidden) return;
    rows.forEach((row, i) => {
      if (row.link && !row.link.icon && linkUrls(row.link).some((u) => iconKey(u.url) === key)) {
        list.children[i]?.querySelector('.sg-icon')?.replaceWith(iconNode(row.link, 'sg-icon'));
      }
    });
  });
  input.addEventListener('keydown', (e) => {
    if (e.isComposing) return;
    if (e.key === 'Escape') { input.value = ''; input.blur(); return; }
    if (!rows.length) return;
    if (e.key === 'Delete' && e.shiftKey && rows[active]?.term) {
      e.preventDefault();
      deleteSearch(rows[active].term).then(suggest).catch(() => emit('notice', t('删除失败，请重试', 'Delete failed. Please try again.')));
      return;
    }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      active = (active + (e.key === 'ArrowDown' ? 1 : -1) + rows.length) % rows.length;
      highlight();
      list.children[active]?.scrollIntoView({ block: 'nearest' });
    } else if (e.key === 'Enter') {
      e.preventDefault();
      rows[active].run(e);
    }
  });

  return {
    el, title: () => t('搜索', 'Search'), input, constrainWidth: true,
    boxResize: { minW: 16, maxW: 60, minH: 2.2, maxH: 4.5 },
    render() {
      const b = state.layout.search;
      input.placeholder = t('搜索', 'Search');
      input.setAttribute('aria-label', t('搜索', 'Search'));
      el.dataset.shape = b.shape;
      el.style.setProperty('--w', b.width);
      el.style.setProperty('--search-height', `${b.height}em`);
      el.style.setProperty('--text-size', b.textSize);
    },
    options: (block, update) => [
      { key: 'shape', label: t('形状', 'Shape'), options: [['pill', t('胶囊', 'Pill')], ['soft', t('柔角', 'Rounded')]] },
      { key: 'width', label: t('宽度', 'Width'), min: 16, max: 60, step: .5, format: (v) => String(Math.round(v)) },
      { key: 'height', label: t('高度', 'Height'), min: 2.2, max: 4.5, step: .1, format: (v) => Number(v).toFixed(1) },
      { key: 'textSize', label: t('字号', 'Font size'), min: .7, max: 1.5, step: .05, format: (v) => `${Math.round(v * 100)}%` },
      h('div', { class: 'insp-foot' },
        h('button', {
          class: 'link-btn', text: t('恢复默认尺寸', 'Reset size'),
          onclick: () => {
            Object.assign(block, { width: 30, height: 2.9, scale: 1, textSize: 1 });
            update(true);
            emit('edit', 'search');
          },
        }),
        h('button', { class: 'link-btn', text: t('搜索引擎与历史 ›', 'Engines & history ›'), onclick: () => emit('settings', { tab: 'prefs', section: 'search' }) })),
    ],
  };
}

// ───────── 天气（默认关闭，仅开启时按需加载 weather.js） ─────────
const weatherUrl = () => (isEn() ? 'https://www.msn.com/en-us/weather/forecast/' : 'https://www.msn.com/zh-cn/weather/forecast/');
let weatherMod = null;
let citiesMod = null;

export function createWeather() {
  const el = h('a', { class: 'weather', href: weatherUrl(), rel: 'noreferrer' });
  const temp = (celsius) => `${Math.round(state.prefs.weatherUnit === 'F' ? celsius * 9 / 5 + 32 : celsius)}°`;
  const message = (text) => mount(el, h('span', { class: 'wx-note', text }));
  const cityLabel = (city) => (city ? (isEn() ? (city.en || citiesMod?.cityDisplayName(city) || city.name) : city.name) : '');
  let pollTimer = 0;
  let renderSeq = 0;

  function syncTimer() {
    clearInterval(pollTimer);
    pollTimer = 0;
    if (state.layout.weather.visible && !document.hidden) {
      pollTimer = setInterval(() => { if (!document.hidden) render(); }, 10 * 60 * 1000);
    }
  }

  function show(data, describe) {
    const b = state.layout.weather;
    const city = state.prefs.weatherCity;
    if (!city) return;
    const [text, icon] = describe(data.code, data.isDay);
    const label = cityLabel(city);
    el.classList.toggle('compact', !!b.compact);
    if (b.compact) {
      mount(el,
        h('div', { class: 'wx-main' },
          svg(icon),
          h('span', { text: temp(data.temp) }),
          h('span', { class: 'wx-city', text: `${label} · ${text}` })));
      return;
    }
    mount(el,
      h('div', { class: 'wx-main' }, svg(icon), h('span', { text: temp(data.temp) })),
      h('div', { class: 'wx-sub', text: `${label} · ${text}${b.range ? `  ${temp(data.low)} / ${temp(data.high)}` : ''}` }));
  }

  async function render() {
    const seq = ++renderSeq;
    const b = state.layout.weather;
    const city = state.prefs.weatherCity;
    el.classList.toggle('compact', !!b.compact);
    const clickable = !city || state.prefs.weatherClick;
    if (clickable) {
      el.href = weatherUrl();
      el.target = city && state.prefs.newTab ? '_blank' : '';
    } else {
      el.removeAttribute('href');
      el.removeAttribute('target');
    }
    el.classList.toggle('no-click', !clickable);
    syncTimer();
    if (!b.visible) return;
    if (!city) { message(t('选择城市', 'Choose city')); return; }

    if (isEn() && !city.en && !citiesMod) {
      citiesMod = await import('./cities.js').catch(() => null);
      if (seq !== renderSeq || !state.layout.weather.visible) return;
    }
    const wx = weatherMod ||= await import('./weather.js');
    if (seq !== renderSeq || !state.layout.weather.visible) return;

    const key = wx.cityKey(city);
    const cached = wx.cachedWeather(city);
    if (cached) show(cached, wx.describe); else message(cityLabel(city));
    wx.fetchWeather(city)
      .then((data) => {
        if (state.layout.weather.visible && wx.cityKey(state.prefs.weatherCity) === key && data !== cached) show(data, wx.describe);
      })
      .catch(() => {
        if (!cached && state.layout.weather.visible && wx.cityKey(state.prefs.weatherCity) === key) {
          message(`${cityLabel(city)} · ${t('暂时无法获取天气', 'Weather unavailable')}`);
        }
      });
  }

  el.addEventListener('click', (e) => {
    if (!state.prefs.weatherCity) { e.preventDefault(); emit('settings', { tab: 'prefs', section: 'weather' }); }
    else if (!state.prefs.weatherClick) e.preventDefault();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { clearInterval(pollTimer); pollTimer = 0; }
    else if (state.layout.weather.visible) render();
  });
  on('weather-cache', () => { if (state.layout.weather.visible) render(); });

  return {
    el, title: () => t('天气', 'Weather'), render,
    options: (b, update) => {
      const rangeRow = control(b, { key: 'range', label: t('显示最低 / 最高温', 'Low / High') }, update);
      rangeRow.hidden = !!b.compact;
      const compactRow = control(b, { key: 'compact', label: t('样式', 'Style'), options: [[false, t('双行', 'Two-line')], [true, t('单行', 'Compact')]] }, (final) => {
        rangeRow.hidden = !!b.compact;
        update(final);
      });
      return [
        compactRow,
        rangeRow,
        h('button', { class: 'link-btn insp-jump', text: t('更换城市与单位 ›', 'City & units ›'), onclick: () => emit('settings', { tab: 'prefs', section: 'weather' }) }),
      ];
    },
  };
}

// ───────── 留白便笺（8 控制点自由缩放，postLayout 同帧精确自适应高度） ─────────
export function createNote() {
  const area = h('textarea', {
    class: 'note-input',
    rows: 1,
    maxLength: 4000,
    placeholder: t('写下此刻想留住的一句话…', 'Write a quiet note…'),
    'aria-label': t('便笺', 'Note'),
    spellcheck: false,
  });
  const copyBtn = h('button', {
    class: 'note-copy',
    title: t('复制便笺', 'Copy note'),
    'aria-label': t('复制便笺', 'Copy note'),
    onclick: async () => {
      if (!area.value.trim()) return;
      const ok = await copyText(area.value);
      emit('notice', ok ? t('已复制便笺', 'Note copied') : t('无法复制', 'Copy failed'));
    },
  }, svg('copy'));
  const el = h('div', { class: 'note-block' }, area, copyBtn);

  function autoHeight() {
    if (!state.layout.note.visible) return;
    if (state.layout.note.height > 0) {
      area.style.removeProperty('height');
      return;
    }
    const top = el.getBoundingClientRect().top;
    const cap = Math.max(60, Math.min(Math.round(innerHeight * .4), Math.round(innerHeight - top - 20)));
    area.style.height = 'auto';
    area.style.height = `${Math.min(Math.max(area.scrollHeight, 24), cap)}px`;
  }

  area.addEventListener('input', () => {
    state.note = area.value;
    el.classList.toggle('is-empty', !area.value.trim());
    autoHeight();
    save(false);
  });
  area.addEventListener('blur', () => {
    if (state.note !== area.value) state.note = area.value;
    save(true);
  });

  function render() {
    const b = state.layout.note;
    area.placeholder = t('写下此刻想留住的一句话…', 'Write a quiet note…');
    area.setAttribute('aria-label', t('便笺', 'Note'));
    copyBtn.title = t('复制便笺', 'Copy note');
    copyBtn.setAttribute('aria-label', t('复制便笺', 'Copy note'));
    el.style.setProperty('--note-w', `${b.width}em`);
    if (b.height > 0) el.style.setProperty('--note-h', `${b.height}em`);
    else el.style.removeProperty('--note-h');
    el.style.setProperty('--note-size', b.textSize);
    el.style.setProperty('--note-align', b.align);
    el.dataset.surface = b.surface;
    el.classList.toggle('fixed-h', b.height > 0);
    if (document.activeElement !== area && area.value !== (state.note || '')) {
      area.value = state.note || '';
    }
    el.classList.toggle('is-empty', !area.value.trim());
    if (el.style.top) autoHeight();
  }

  return {
    el, title: () => t('便笺', 'Note'), anchor: 'top', constrainWidth: true,
    boxResize: { minW: 14, maxW: 48, minH: 2.2, maxH: 28 },
    render,
    postLayout: autoHeight,
    options: (block, update) => [
      { key: 'surface', label: t('样式', 'Style'), options: [['ink', t('无框文字', 'Frameless')], ['glass', t('磨砂卡片', 'Glass')]] },
      { key: 'align', label: t('对齐', 'Align'), options: [['left', t('左', 'Left')], ['center', t('中', 'Center')], ['right', t('右', 'Right')]] },
      { key: 'width', label: t('宽度', 'Width'), min: 14, max: 48, step: .5, format: (v) => String(Math.round(v)) },
      { key: 'height', label: t('高度', 'Height'), min: 0, max: 28, step: .5, format: (v) => (v > 0 ? Number(v).toFixed(1) : t('自动', 'Auto')) },
      { key: 'textSize', label: t('字号', 'Font size'), min: .7, max: 1.5, step: .05, format: (v) => `${Math.round(v * 100)}%` },
      h('button', {
        class: 'link-btn insp-jump', text: t('恢复默认尺寸', 'Reset size'),
        onclick: () => {
          Object.assign(block, { width: 22, height: 0, textSize: 1, scale: 1 });
          update(true);
          emit('edit', 'note');
        },
      }),
      noteEl(t('纯本地实时保存，跨标签页同步，随 JSON 备份导出。失焦后自动隐入留白。', 'Saved locally in real time, synced across tabs, and included in JSON backups.')),
    ],
  };
}
