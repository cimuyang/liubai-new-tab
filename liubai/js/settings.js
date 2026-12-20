// 统一设置中心（按需懒加载）：外观 / 偏好 / 图标 / 数据 四枚顶部胶囊页签。
// 分组微底卡片、实时双语切换、自定义快捷前缀、锚点定位与滚动位置保持。

import { state, save, local, saveLocal, linkUrls, listBackups, recoveryDraft, MAX_CUSTOM_SHORTCUTS } from './store.js';
import { h, mount, svg, pickFile, emit } from './dom.js';
import { setLocale, t } from './i18n.js';
import { sheet, confirm, control, field, toast } from './ui.js';
import { getPresets, usesImage, activeImage, activeImageSlot, setImage, clearImage, clearDarkImage, applyAppearance } from './wallpaper.js';
import { BING_ACCESS, bingNote, bingFetch, bingList, useBing, dailyBing, bumpBingSelection, clearBingCache } from './bing.js';
import {
  validSearchTemplate, validShortcutPrefix, defaultShortcuts, getShortcuts,
  isSearchHistoryEnabled, getHistoryEnabledRaw, setSearchHistoryEnabled, clearSearchHistory,
} from './search-settings.js';
import { automaticIcon, iconKey, primeIcons, useSiteIcon } from './icons.js';
import { canFetchSiteIcon, canUseIconService, fetchSiteIcons, siteResult, iconSource } from './site-icons.js';
import { countLinks, exportBackup, restoreBackupData, restoreFromFile, importBookmarks } from './data.js';

const TAB_IDS = ['appearance', 'prefs', 'icons', 'data'];
const tabLabel = (id) => ({
  appearance: t('外观', 'Appearance'),
  prefs: t('偏好', 'Preferences'),
  icons: t('图标', 'Icons'),
  data: t('数据', 'Data'),
})[id];

const card = (title, section, ...kids) => h('section', {
  class: 'card stack',
  ...(section && { dataset: { section } }),
}, title && h('h3', { class: 'section-title', text: title }), ...kids);

export function openSettings(initialTab = 'appearance', initialSection = null) {
  let tab = TAB_IDS.includes(initialTab) ? initialTab : 'appearance';
  let closed = false;
  let dialog;
  let iconOp = null;
  let iconGen = 0;
  let wallpaperRev = 0;

  const thumbnails = new Set();
  let gallery = null;

  let initialFocusEl = null;

  const body = h('div', { class: 'stack' });
  const nav = h('div', { class: 'seg settings-tabs', role: 'tablist', 'aria-label': t('设置分类', 'Settings sections') });

  function renderNav() {
    nav.setAttribute('aria-label', t('设置分类', 'Settings sections'));
    mount(nav, TAB_IDS.map((id) => h('button', {
      role: 'tab',
      class: id === tab ? 'on' : '',
      'aria-selected': String(id === tab),
      text: tabLabel(id),
      onclick: () => {
        if (tab === id) return;
        tab = id;
        renderNav();
        renderTab();
      },
    })));
  }

  function keepScroll(fn) {
    const scroller = body.closest('.sheet-body');
    const top = scroller?.scrollTop || 0;
    fn();
    if (scroller) scroller.scrollTop = top;
  }

  // ───────── 1. 外观 ─────────
  function renderAppearance() {
    const a = state.appearance;
    const percent = (v) => `${Math.round(v * 100)}%`;
    const pin = () => { wallpaperRev++; bumpBingSelection(); if (a.bing === 'daily') a.bing = 'manual'; };
    const apply = (final = true) => { applyAppearance(false, { fast: !final }); if (final) save(); };

    async function pickWallpaper(slot = 'image') {
      const picked = await pickFile('image/*');
      if (!picked || closed) return;
      const rev = ++wallpaperRev;
      try {
        if (await setImage(picked, '', () => !closed && rev === wallpaperRev, slot)) {
          if (slot === 'image') pin();
          save(true);
          if (slot === 'imageDark' && activeImageSlot() !== 'imageDark') {
            toast(t('深色模式壁纸已设置，切至深色时自动生效', 'Dark mode wallpaper saved. It activates in dark mode.'));
          }
        }
      } catch (error) {
        toast(error.message || t('无法设置壁纸', 'Unable to set wallpaper'));
      }
      if (!closed && tab === 'appearance') keepScroll(renderAppearance);
    }

    async function setBing() {
      bumpBingSelection();
      if (a.bing === 'off') await chrome.permissions.remove(BING_ACCESS).catch(() => {});
      else if (!await chrome.permissions.request(BING_ACCESS).catch(() => false)) {
        a.bing = 'off';
        toast(t('没有获得连接必应的权限', 'Bing permission was not granted'));
      }
      save();
      keepScroll(renderAppearance);
      if (a.bing === 'daily') { await dailyBing(true); if (!closed && tab === 'appearance') keepScroll(renderAppearance); }
    }

    async function loadGallery() {
      gallery = 'loading';
      keepScroll(renderAppearance);
      try {
        if (!await chrome.permissions.request(BING_ACCESS).catch(() => false)) throw new Error('denied');
        const items = await bingList();
        if (closed || a.bing === 'off') return;
        gallery = items.length ? items : 'error';
      } catch {
        gallery = 'error';
        for (const url of thumbnails) URL.revokeObjectURL(url);
        thumbnails.clear();
      }
      if (!closed && tab === 'appearance') keepScroll(renderAppearance);
    }

    function galleryNode() {
      if (gallery === 'loading') return h('p', { class: 'note', text: t('正在载入…', 'Loading…') });
      if (!Array.isArray(gallery)) {
        return h('button', {
          class: 'btn',
          text: gallery ? t('无法连接必应，点击重试', 'Could not reach Bing — retry') : t('浏览近期壁纸', 'Browse recent wallpapers'),
          onclick: loadGallery,
        });
      }
      return h('div', { class: 'gallery' }, gallery.map((item) => {
        if (item.tile) {
          item.tile.classList.toggle('on', usesImage() && activeImage()?.credit === item.credit);
          return item.tile;
        }
        const tile = item.tile = h('button', { class: 'swatch busy', title: item.credit, disabled: true });
        const preview = async () => {
          tile.disabled = true;
          tile.classList.add('busy');
          try {
            const blob = await (await bingFetch(item.base + '_320x180.jpg')).blob();
            if (closed) return;
            item.thumb = URL.createObjectURL(blob);
            thumbnails.add(item.thumb);
            mount(tile, h('img', { src: item.thumb, alt: '' }));
          } catch { tile.textContent = t('重试', 'Retry'); }
          finally { tile.disabled = false; tile.classList.remove('busy'); }
        };
        tile.onclick = async () => {
          if (!item.thumb) return preview();
          for (const g of gallery) g.tile?.classList.remove('on');
          tile.classList.add('on');
          try {
            if (await useBing(item, { instant: true })) {
              if (a.bing === 'daily') { a.bing = 'manual'; save(true); }
            }
          } catch (error) {
            toast(error.message || t('壁纸下载失败', 'Wallpaper download failed'));
          } finally {
            if (!closed && tab === 'appearance') keepScroll(renderAppearance);
          }
        };
        preview();
        return tile;
      }));
    }

    const image = usesImage();
    const photo = activeImage();
    const showDarkPair = !!local.image && (a.theme === 'auto' || !!local.imageDark);
    const swatch = (label, on, props, onclick, ...kids) => h('button', { class: `swatch${on ? ' on' : ''}`, title: label, onclick, ...props }, ...kids);
    const colorInput = h('input', {
      type: 'color', value: a.inkColor, 'aria-label': t('自定义字色', 'Custom text color'),
      oninput: (e) => { a.inkColor = e.target.value; apply(false); },
      onchange: (e) => { a.inkColor = e.target.value; apply(true); },
    });
    const customColorRow = h('label', { class: 'row icon-color', hidden: a.ink !== 'custom' },
      h('span', { class: 'row-label', text: t('自定义色', 'Color') }), colorInput);

    const dimRow = control(a, { key: 'dim', label: t('暗化', 'Dim'), min: 0, max: .7, step: .01, format: percent }, apply);
    const blurRow = control(a, { key: 'blur', label: t('模糊', 'Blur'), min: 0, max: 40 }, apply);
    const creditNote = h('p', { class: 'note' });
    dimRow.hidden = !image;
    blurRow.hidden = !image;
    creditNote.textContent = photo?.credit || '';
    creditNote.hidden = !(image && photo?.credit);

    const presetButtons = new Map();
    let mainImgSwatch = null;
    let darkImgSwatch = null;

    const syncWallpaperControls = () => {
      const imgOn = usesImage();
      const curPhoto = activeImage();
      for (const [id, btn] of presetButtons) {
        btn.classList.toggle('on', !imgOn && document.documentElement.dataset.wall === id);
      }
      mainImgSwatch?.classList.toggle('on', imgOn && curPhoto === local.image);
      darkImgSwatch?.classList.toggle('on', imgOn && curPhoto === local.imageDark);
      dimRow.hidden = !imgOn;
      blurRow.hidden = !imgOn;
      creditNote.textContent = curPhoto?.credit || '';
      creditNote.hidden = !(imgOn && curPhoto?.credit);
    };

    const choose = (id) => {
      pin();
      a.wallpaper = id;
      apply(true);
      syncWallpaperControls();
    };

    const presetNodes = getPresets().map(([id, name]) => {
      const btn = swatch(name, !image && document.documentElement.dataset.wall === id, { dataset: { wall: id } }, () => choose(id));
      presetButtons.set(id, btn);
      return btn;
    });
    if (local.image) {
      mainImgSwatch = swatch(
        local.image.credit ? t('必应壁纸', 'Bing wallpaper') : t('浅色 / 主壁纸', 'Light / Main wallpaper'),
        image && photo === local.image,
        { style: `background-image: url("${local.image.preview}")` },
        () => choose('image'),
      );
    }
    if (showDarkPair) {
      darkImgSwatch = swatch(
        local.imageDark ? t('深色模式壁纸（点击更换）', 'Dark wallpaper (click to change)') : t('为深色模式配图', 'Add dark mode wallpaper'),
        image && photo === local.imageDark,
        local.imageDark
          ? { class: `swatch dark-pair${image && photo === local.imageDark ? ' on' : ''}`, style: `background-image: url("${local.imageDark.preview}")` }
          : { class: 'swatch dark-pair' },
        () => pickWallpaper('imageDark'),
        h('span', { class: 'swatch-badge' }, svg('moon')),
      );
    }

    mount(body,
      card(t('主题与文字', 'Theme & Typography'), 'theme',
        control(a, { key: 'theme', label: t('主题', 'Theme'), options: [['auto', t('跟随系统', 'System')], ['light', t('浅色', 'Light')], ['dark', t('深色', 'Dark')]] }, () => {
          apply(true);
          const nextShowDarkPair = !!local.image && (a.theme === 'auto' || !!local.imageDark);
          if (nextShowDarkPair !== showDarkPair) keepScroll(renderAppearance);
          else syncWallpaperControls();
        }),
        control(a, { key: 'ink', label: t('页面字色', 'Text color'), options: [['auto', t('自动', 'Auto')], ['light', t('浅色', 'Light')], ['dark', t('深色', 'Dark')], ['custom', t('自定义', 'Custom')]] }, () => {
          apply(true);
          customColorRow.hidden = a.ink !== 'custom';
        }),
        customColorRow,
        control(a, { key: 'inkShadow', label: t('文字阴影', 'Text shadow') }, () => apply(true))),

      card(t('壁纸', 'Wallpaper'), 'wallpaper',
        h('div', { class: 'swatches' },
          presetNodes,
          mainImgSwatch,
          darkImgSwatch,
          swatch(t('选择图片', 'Choose image'), false, { text: '＋' }, () => pickWallpaper('image'))),
        (local.image || local.imageDark) && h('div', { class: 'row subtle-row wrap-row' },
          h('span', {
            class: 'note grow',
            text: local.imageDark
              ? t('系统切至深色时自动切换为深色配图。', 'Automatically switches to the dark wallpaper in dark mode.')
              : showDarkPair
                ? t('点击月牙格子，可为深色模式单独配一张壁纸。', 'Click the moon tile to pair a separate dark wallpaper.')
                : t('壁纸原图仅保存在当前浏览器本机。', 'Original image stays locally in this browser.'),
          }),
          local.image && h('button', {
            class: 'link-btn', text: t('清除主壁纸', 'Remove image'),
            onclick: async () => { pin(); await clearImage('image'); keepScroll(renderAppearance); },
          }),
          local.imageDark && h('button', {
            class: 'link-btn', text: t('清除深色配图', 'Remove dark'),
            onclick: async () => { await clearDarkImage(); keepScroll(renderAppearance); },
          })),
        dimRow,
        blurRow,
        creditNote),

      card(t('必应壁纸', 'Bing Wallpaper'), 'bing',
        control(a, { key: 'bing', label: t('更新方式', 'Mode'), options: [['off', t('关闭', 'Off')], ['manual', t('手动', 'Manual')], ['daily', t('每日自动', 'Daily')]] }, setBing),
        h('p', { class: 'note', text: bingNote(a.bing) }),
        a.bing !== 'off' && galleryNode()),
    );
  }

  // ───────── 2. 偏好 ─────────
  function renderPrefs(focusSection = null) {
    const p = state.prefs;
    const notifyPrefs = () => { save(true); emit('prefs'); };

    const address = h('input', {
      class: 'input', type: 'url', value: p.searchCustom,
      placeholder: 'https://example.com/search?q={query}', 'aria-label': t('自定义搜索地址', 'Custom search URL'),
    });
    const commitCustom = () => {
      const custom = address.value.trim();
      if (!validSearchTemplate(custom)) {
        address.setCustomValidity(t('请输入包含 {query} 的 HTTPS 搜索地址', 'Enter an HTTPS URL containing {query}'));
        address.reportValidity();
        return false;
      }
      p.searchEngine = 'custom';
      p.searchCustom = custom;
      save(true);
      return true;
    };
    address.oninput = () => address.setCustomValidity('');
    address.onkeydown = (e) => { if (e.key === 'Enter' && !e.isComposing && commitCustom()) toast(t('自定义搜索已保存', 'Custom search saved')); };

    const customWrap = h('div', { class: 'stack', hidden: p.searchEngine !== 'custom' },
      h('div', { class: 'url-single-row' },
        address,
        h('button', { class: 'btn', text: t('应用', 'Apply'), onclick: () => { if (commitCustom()) toast(t('自定义搜索已保存', 'Custom search saved')); } })),
      h('p', { class: 'note', text: t('用 {query} 表示搜索词，例如 https://duckduckgo.com/?q={query}', 'Use {query} as placeholder, e.g. https://duckduckgo.com/?q={query}') }));

    const engineCtrl = control(p, {
      key: 'searchEngine', label: t('搜索引擎', 'Engine'),
      options: [['default', t('浏览器默认', 'Default')], ['google', t('谷歌', 'Google')], ['bing', t('必应', 'Bing')], ['custom', t('自定义', 'Custom')]],
    }, () => {
      customWrap.hidden = p.searchEngine !== 'custom';
      if (p.searchEngine !== 'custom') save(true);
      else if (validSearchTemplate(address.value.trim())) commitCustom();
      else address.focus();
    });

    // 自定义快捷前缀管理器（默认折叠，零视觉噪音）
    const shortcutList = h('div', { class: 'stack shortcut-list' });
    const scPrefix = h('input', { class: 'input sc-prefix', placeholder: t('短码', 'Key'), maxLength: 6, spellcheck: false });
    const scLabel = h('input', { class: 'input sc-label', placeholder: t('名称', 'Label'), maxLength: 24, spellcheck: false });
    const scTpl = h('input', { class: 'input sc-tpl', placeholder: 'https://…{query}', maxLength: 2048, spellcheck: false });
    const resetShortcutsBtn = h('button', {
      class: 'link-btn', text: t('恢复默认', 'Reset defaults'),
      onclick: () => {
        p.customShortcuts = null;
        save(true);
        emit('search-settings');
        paintShortcuts();
      },
    });
    function paintShortcuts() {
      const items = getShortcuts();
      resetShortcutsBtn.hidden = !Array.isArray(p.customShortcuts);
      mount(shortcutList, items.map((item) => h('div', { class: 'shortcut-row' },
        h('span', { class: 'sg-badge', text: item.prefix }),
        h('span', { class: 'sc-name', text: item.label }),
        h('span', { class: 'sc-url', text: item.template, title: item.template }),
        h('button', {
          class: 'mini-op danger', title: t('移除', 'Remove'), 'aria-label': t('移除', 'Remove'),
          onclick: () => {
            const next = getShortcuts().filter((s) => s.prefix !== item.prefix);
            p.customShortcuts = next;
            save(true);
            emit('search-settings');
            paintShortcuts();
          },
        }, svg('close')))));
    }
    paintShortcuts();
    const addShortcut = () => {
      const prefix = scPrefix.value.trim().toLowerCase();
      const label = scLabel.value.trim() || prefix.toUpperCase();
      const template = scTpl.value.trim();
      if (!validShortcutPrefix(prefix)) { toast(t('短码需为 1~6 位字母或数字', 'Prefix must be 1–6 letters or digits')); scPrefix.focus(); return; }
      if (!validSearchTemplate(template)) { toast(t('请输入包含 {query} 的 HTTPS 地址', 'Enter an HTTPS URL containing {query}')); scTpl.focus(); return; }
      const current = getShortcuts().filter((s) => s.prefix !== prefix);
      if (current.length >= MAX_CUSTOM_SHORTCUTS) { toast(t(`最多保留 ${MAX_CUSTOM_SHORTCUTS} 条快捷前缀`, `Maximum ${MAX_CUSTOM_SHORTCUTS} shortcuts`)); return; }
      p.customShortcuts = [...current, { prefix, label, template }];
      scPrefix.value = scLabel.value = scTpl.value = '';
      save(true);
      emit('search-settings');
      paintShortcuts();
    };
    const shortcutDetails = h('details', { class: 'icon-more shortcut-mgr' },
      h('summary', { text: t('管理快捷前缀', 'Manage search shortcuts') }),
      shortcutList,
      h('div', { class: 'shortcut-add' }, scPrefix, scLabel, scTpl,
        h('button', { class: 'btn', text: t('添加', 'Add'), onclick: addShortcut })),
      h('div', { class: 'row subtle-row' },
        h('span', { class: 'note grow', text: t('输入「短码 + 空格 + 关键词」即可直达对应站点搜索。', 'Type “prefix + space + query” in the search bar.') }),
        resetShortcutsBtn));

    const historyToggle = h('input', { type: 'checkbox', class: 'switch', checked: getHistoryEnabledRaw() });
    const clearBtn = h('button', {
      class: 'link-btn', text: t('清空记录', 'Clear'), hidden: !historyToggle.checked,
      onclick: async () => {
        try { await clearSearchHistory(); toast(t('搜索历史已清空', 'Search history cleared')); } catch { toast(t('清空失败', 'Failed to clear')); }
      },
    });
    historyToggle.onchange = async () => {
      const checked = historyToggle.checked;
      historyToggle.disabled = true;
      try { await setSearchHistoryEnabled(checked); }
      catch { historyToggle.checked = getHistoryEnabledRaw(); toast(t('设置保存失败', 'Failed to save setting')); }
      historyToggle.disabled = false;
      clearBtn.hidden = !historyToggle.checked;
    };

    // 天气城市选择器
    const cityInput = h('input', {
      class: 'input', placeholder: t('输入城市（中文 / 拼音 / 英文，或 纬度, 经度）', 'City name or “lat, lon”'),
      value: p.weatherCity ? (t(p.weatherCity.name, p.weatherCity.en || p.weatherCity.name)) : '',
      spellcheck: false, 'aria-label': t('天气城市', 'Weather city'),
    });
    const cityResults = h('div', { class: 'city-list' });
    const clearCityBtn = h('button', {
      class: 'link-btn', text: t('清除', 'Clear'), hidden: !p.weatherCity,
      onclick: () => {
        p.weatherCity = null;
        local.weather = null;
        saveLocal('weather');
        cityInput.value = '';
        cityResults.replaceChildren();
        clearCityBtn.hidden = true;
        notifyPrefs();
      },
    });
    let cityItems = [];
    let cityIdx = 0;
    let citySeq = 0;
    const findCities = async (q) => (await import('./cities.js')).searchCities(q);
    const cityText = (c) => t(c.name, c.en || c.name);
    const paintCities = () => {
      mount(cityResults, cityItems.map((city, i) => h('button', {
        class: i === cityIdx ? 'on' : '',
        text: city.en && city.en !== city.name ? `${cityText(city)}  ·  ${t(city.en, city.name)}` : city.name,
        onpointerdown: (e) => e.preventDefault(),
        onclick: () => chooseCity(city),
      })));
    };
    const chooseCity = (city) => {
      p.weatherCity = city;
      local.weather = null;
      saveLocal('weather');
      cityInput.value = cityText(city);
      cityItems = [];
      cityResults.replaceChildren();
      clearCityBtn.hidden = false;
      notifyPrefs();
    };
    cityInput.addEventListener('input', async () => {
      const seq = ++citySeq;
      const found = await findCities(cityInput.value);
      if (seq !== citySeq) return;
      cityItems = found;
      cityIdx = 0;
      paintCities();
    });
    cityInput.addEventListener('keydown', async (e) => {
      if (e.isComposing) return;
      if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && cityItems.length) {
        e.preventDefault();
        cityIdx = (cityIdx + (e.key === 'ArrowDown' ? 1 : -1) + cityItems.length) % cityItems.length;
        paintCities();
      } else if (e.key === 'Enter') {
        e.preventDefault();
        const pick = cityItems[cityIdx] || (await findCities(cityInput.value))[0];
        if (pick) chooseCity(pick);
      }
    });

    const langCtrl = control(p, {
      key: 'language', label: t('语言', 'Language'),
      options: [['auto', t('跟随浏览器', 'Auto')], ['zh', '简体中文'], ['en', 'English']],
    }, () => {
      setLocale(p.language);
      save(true);
      emit('prefs');
      syncDialogChrome();
      renderNav();
      keepScroll(() => renderPrefs());
    });

    mount(body,
      card(t('搜索', 'Search'), 'search',
        engineCtrl,
        customWrap,
        control(p, { key: 'searchShortcuts', label: t('快捷前缀与计算', 'Shortcuts & math') }, () => { save(true); emit('search-settings'); }),
        h('p', { class: 'note', text: t('支持短码加空格直达站点搜索，或直接输入算式回车复制结果。', 'Use prefix + space for quick site search, or type math expressions to copy results.') }),
        shortcutDetails,
        h('div', { class: 'row' },
          h('label', { class: 'row grow' }, h('span', { class: 'row-label grow', text: t('记住最近搜索', 'Save recent searches') }), historyToggle),
          clearBtn),
        h('p', { class: 'note', text: t('仅存本机最多 30 条，不进入备份，无痕窗口不记录，关闭即清空。', 'Up to 30 local items, excluded from backups and incognito. Turning off clears history.') })),

      card(t('常规与时间', 'General & Clock'), 'general',
        langCtrl,
        control(p, { key: 'newTab', label: t('在新标签页打开链接', 'Open links in new tab') }, notifyPrefs),
        control(p, { key: 'tabsWheel', label: t('滚轮切换分组', 'Scroll wheel switches groups') }, notifyPrefs),
        control(p, { key: 'hour24', label: t('24 小时制', '24-hour clock') }, notifyPrefs),
        control(p, { key: 'seconds', label: t('时钟显示秒', 'Show seconds') }, notifyPrefs)),

      card(t('天气', 'Weather'), 'weather',
        h('div', { class: 'field' },
          h('div', { class: 'field-head' }, h('span', { text: t('城市', 'City') }), clearCityBtn),
          cityInput,
          cityResults),
        control(p, { key: 'weatherUnit', label: t('温度单位', 'Unit'), options: [['C', t('摄氏 °C', 'Celsius °C')], ['F', t('华氏 °F', 'Fahrenheit °F')]] }, notifyPrefs),
        control(p, { key: 'weatherClick', label: t('点击打开天气详情', 'Open forecast on click') }, notifyPrefs)),
    );

    if (focusSection === 'weather') initialFocusEl = cityInput;
    if (focusSection) {
      requestAnimationFrame(() => {
        const target = body.querySelector(`[data-section="${focusSection}"]`);
        target?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      });
    }
  }

  // ───────── 3. 图标 ─────────
  function renderIcons() {
    const { select: provider, note: providerNote } = iconSource();
    const pixels = Math.min(256, Math.max(96, Math.round(72 * devicePixelRatio)));
    const activeGroup = state.groups[local.active] || state.groups[0];
    const scope = h('select', { class: 'input', 'aria-label': t('查找范围', 'Scope') },
      h('option', { value: 'all', text: t('所有分组', 'All groups') }),
      h('option', { value: 'group', text: t(`当前分组（${activeGroup.name}）`, `Current group (${activeGroup.name})`) }));

    let urls = [];
    let additional = [];
    let approved = [];
    const upgraded = new Set();
    const status = h('p', { class: 'note', role: 'status' });
    const start = h('button', { class: 'btn primary', text: t('查找高清图标', 'Find HD icons') });

    async function prepare() {
      const revision = ++iconGen;
      additional = [];
      approved = [];
      upgraded.clear();
      start.textContent = t('查找高清图标', 'Find HD icons');
      start.onclick = run;
      start.disabled = true;

      const sourceLinks = (scope.value === 'all' ? state.groups.flatMap((g) => g.links) : activeGroup.links).filter((link) => !link.icon);
      const eligible = sourceLinks
        .flatMap((link) => linkUrls(link))
        .filter((entry) => (provider.value === 'service' ? canUseIconService(entry.url) : canFetchSiteIcon(entry.url)));

      await primeIcons(eligible.map((e) => ({ url: e.url }))).catch(() => {});
      if (closed || tab !== 'icons' || revision !== iconGen) return;

      urls = [...new Map(
        eligible.filter((entry) => (automaticIcon(entry.url)?.size || 0) < pixels).map((entry) => [iconKey(entry.url), entry.url]),
      ).values()];
      const siteCount = new Set(urls.map((u) => { try { return new URL(u).origin; } catch { return u; } })).size;
      status.textContent = urls.length
        ? t(`待检查 ${siteCount} 个站点（${urls.length} 个网址）`, `${siteCount} site(s) (${urls.length} URLs) ready to check`)
        : t('当前全部自动图标已足够清晰', 'All automatic icons are already sharp');
      start.disabled = !urls.length;
    }

    async function run() {
      start.disabled = true;
      scope.disabled = true;
      provider.disabled = true;
      status.textContent = t('正在查找图标…', 'Checking icons…');
      iconOp?.abort();
      const op = iconOp = new AbortController();
      const originsToRequest = [...new Set([...approved, ...additional])];
      const result = await fetchSiteIcons(urls, op.signal, originsToRequest, provider.value,
        (done, total) => { if (!op.signal.aborted) status.textContent = t(`已检查 ${done} / ${total} 个站点`, `Checked ${done} / ${total} sites`); });
      if (op.signal.aborted || closed) return;
      scope.disabled = false;
      provider.disabled = false;
      if (result.status !== 'done') {
        status.textContent = result.status === 'denied' ? t('未获得访问权限', 'Permission denied') : t('暂时无法获取，请稍后重试', 'Unable to fetch right now');
        start.disabled = false;
        return;
      }
      approved = originsToRequest;
      const remaining = [];
      const origins = new Set();
      for (const url of urls) {
        if (op.signal.aborted || closed) return;
        const found = siteResult(result, url);
        const icon = found?.icons[0];
        const previous = automaticIcon(url)?.size || 0;
        if (icon && icon.size >= previous && (await useSiteIcon(url, icon)).used) upgraded.add(url);
        if (found?.origins.length && (automaticIcon(url)?.size || 0) < pixels) {
          remaining.push(url);
          found.origins.forEach((origin) => origins.add(origin));
        }
      }
      urls = remaining;
      additional = [...origins];
      status.textContent = t(`已升级 ${upgraded.size} 个图标。`, `Upgraded ${upgraded.size} icon(s). `);
      if (additional.length) {
        status.textContent += t(
          `可继续查找网站声明的图片来源：${additional.map((origin) => new URL(origin).hostname).join('、')}`,
          `Additional image hosts declared: ${additional.map((origin) => new URL(origin).hostname).join(', ')}`,
        );
        start.textContent = t('继续获取图片站图标', 'Fetch linked host icons');
        start.onclick = run;
        start.disabled = false;
      } else {
        start.textContent = t('重新检查', 'Check again');
        start.onclick = prepare;
        start.disabled = false;
      }
    }

    scope.addEventListener('change', prepare);
    provider.addEventListener('change', prepare);
    mount(body,
      card(t('批量查找高清图标', 'Bulk HD Icon Lookup'), 'icons',
        h('p', { class: 'note', text: t('仅升级缺失或低清的自动网站图标，并保留在当前浏览器缓存。', 'Upgrades missing or low-res site icons and caches them locally.') }),
        field(t('范围', 'Scope'), scope),
        field(t('来源', 'Source'), provider),
        providerNote,
        status,
        start));
    prepare();
  }

  // ───────── 4. 数据（同步立绘骨架，零旧页残留） ─────────
  function renderData() {
    const engineNames = {
      default: t('浏览器默认', 'Browser default'),
      google: t('谷歌', 'Google'),
      bing: t('必应', 'Bing'),
      custom: t('自定义 HTTPS 地址', 'Custom HTTPS'),
    };
    const engineLabel = engineNames[state.prefs.searchEngine] || engineNames.default;
    const bing = {
      off: t('关闭', 'Off'),
      manual: t('手动：只在浏览壁纸时连接', 'Manual: connects only when browsing'),
      daily: t('每日自动：每天连接一次', 'Daily: connects once per day'),
    }[state.appearance.bing];

    const backupRows = h('div', { class: 'stack' });
    mount(body,
      card(t('导入与备份', 'Import & Backup'), 'backup',
        h('div', { class: 'actions' },
          h('button', { class: 'btn', text: t('从收藏夹导入', 'Import Bookmarks'), onclick: () => { dialog.close(); importBookmarks(); } }),
          h('button', { class: 'btn', text: t('导出备份', 'Export JSON'), onclick: () => exportBackup() }),
          h('button', { class: 'btn', text: t('从备份恢复', 'Restore JSON'), onclick: () => restoreFromFile(() => dialog.close()) })),
        h('p', { class: 'note', text: t('备份包含链接（含多开合集）、自定义图标、布局、偏好、快捷前缀与便笺。壁纸原图、搜索历史与自动图标缓存留在当前浏览器。', 'Backups include links, multi-URL stacks, custom icons, layouts, preferences, shortcuts, and notes. Wallpapers, search history, and cached icons stay local.') }),
        recoveryDraft && h('button', { class: 'btn', text: t('导出本页未保存的改动', 'Export unsaved changes'), onclick: () => exportBackup(recoveryDraft) })),

      card(t('自动备份', 'Auto Backups'), 'autobackup',
        h('p', { class: 'note', text: t('每天第一次打开且已有内容时自动保存一份，保留最近 7 天。', 'Saves one snapshot per day on first open, keeping the last 7 days.') }),
        backupRows),

      card(t('隐私', 'Privacy'), 'privacy',
        h('p', { class: 'note', text: t(`搜索：当前使用${engineLabel}；搜索历史${isSearchHistoryEnabled() ? '已开启（仅存本机最多 30 条，无痕不记录，不入备份）' : '已关闭'}。`, `Search: ${engineLabel}. History is ${isSearchHistoryEnabled() ? 'on (local only, up to 30 items)' : 'off'}.`) }),
        h('p', { class: 'note', text: t(`天气：${state.layout.weather.visible ? '已开启，只向 Open-Meteo 发送约 10 公里精度的坐标' : '关闭'}。`, `Weather: ${state.layout.weather.visible ? 'on (sends ~10 km rounded coordinates to Open-Meteo only)' : 'off'}.`) }),
        h('p', { class: 'note', text: t(`必应壁纸：${bing}。`, `Bing wallpaper: ${bing}.`) }),
        h('p', { class: 'note', text: t('自动图标读取本地缓存；主动查找时仅请求明确授权的网站或 Icon Horse，不带 Cookie。多开链接与便笺完全在本地运行，零额外权限。', 'Auto icons read local browser cache; HD lookup requests only explicitly granted origins without cookies. Stacks and notes run 100% locally.') })),
    );

    listBackups().catch(() => ({})).then((backups) => {
      if (closed || tab !== 'data') return;
      mount(backupRows, Object.keys(backups).sort().reverse().map((day) => h('div', { class: 'row' },
        h('span', { class: 'row-label grow', text: t(`${day}　${countLinks(backups[day])} 个链接`, `${day}  ·  ${countLinks(backups[day])} links`) }),
        h('button', {
          class: 'link-btn',
          text: t('恢复', 'Restore'),
          onclick: () => confirm({
            title: t(`恢复到 ${day}？`, `Restore backup from ${day}?`),
            note: t('链接、分组、布局与偏好将回到那天保存时的状态。', 'Links, groups, layout, and preferences will revert to that snapshot.'),
            label: t('恢复', 'Restore'),
            onConfirm: async () => { await restoreBackupData(backups[day]); dialog.close(); },
          }),
        }))));
    });
  }

  function renderTab(focusSection = null) {
    iconGen++;
    iconOp?.abort();
    iconOp = null;
    if (tab === 'appearance') renderAppearance();
    else if (tab === 'prefs') renderPrefs(focusSection);
    else if (tab === 'icons') renderIcons();
    else renderData();
  }

  function syncDialogChrome() {
    const titleEl = body.closest('.sheet')?.querySelector('h2');
    if (titleEl) titleEl.textContent = t('设置', 'Settings');
    if (dialog?.primary) dialog.primary.textContent = t('完成', 'Done');
  }

  renderNav();
  renderTab(initialSection);
  dialog = sheet({
    title: t('设置', 'Settings'),
    body: [nav, body],
    focusTarget: initialFocusEl,
    actions: [{ label: t('完成', 'Done'), primary: true }],
    onClose: () => {
      closed = true;
      iconGen++;
      iconOp?.abort();
      clearBingCache(); // 不中断用户刚选中的正在落盘的必应下载
      for (const url of thumbnails) URL.revokeObjectURL(url);
      thumbnails.clear();
    },
  });
}
