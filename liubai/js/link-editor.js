// 链接与多址合集编辑器（按需懒加载）。
// 零嵌套结构：单网址满宽输入 + 右上角「+ 多开网址」，图标统一为「网站 / 文字 / 图片」三模式，无模式串味。

import { state, isIconImage, isMultiLink, linkUrls, normalizeLink, MAX_MULTI_URLS } from './store.js';
import { h, mount, svg, normalizeUrl, on, pickFile, shortText } from './dom.js';
import { t } from './i18n.js';
import { sheet, toast, field, control } from './ui.js';
import { PRESET_COLORS, automaticIcon, iconKey, iconNode, iconQuality, refreshIcons, useSiteIcon } from './icons.js';
import { canFetchSiteIcon, canUseIconService, fetchSiteIcons, siteResult, iconSource } from './site-icons.js';
import { saveSlots } from './link-positions.js';
import { describeIcon } from './icon-image.js';

const rgbToHex = (fill) => '#' + String(fill || '60 100 126').split(' ').slice(0, 3)
  .map((v) => Math.max(0, Math.min(255, Number(v) || 0)).toString(16).padStart(2, '0')).join('');

export function editLink(link, { current, fixed, allLinks, targetPixels, changed, prefill = null }) {
  const { select: provider, note: providerNote } = iconSource();
  const group = link ? state.groups.find((g) => g.links.includes(link)) : current();
  const groupSelect = h('select', { class: 'input' }, state.groups.map((item, index) =>
    h('option', { value: String(index), text: item.name })));
  groupSelect.value = String(state.groups.indexOf(group));
  const groups = state.groups.slice();

  const name = h('input', {
    class: 'input',
    value: link?.name || prefill?.name || '',
    placeholder: t('留空则显示域名', 'Leave blank to use domain'),
    spellcheck: false,
    maxLength: 256,
  });
  const entries = isMultiLink(link)
    ? link.urls.map((u) => ({ url: u.url, name: u.name || '' }))
    : [{ url: link?.url || prefill?.url || '', name: '' }];

  const urlLabel = h('span', { text: t('网址', 'URL') });
  const addMultiBtn = h('button', {
    class: 'link-btn',
    text: t('+ 多开网址', '+ Multi-URL'),
    onclick: () => {
      if (entries.length >= MAX_MULTI_URLS) return;
      entries.push({ url: '', name: '' });
      renderUrls(entries.length - 1);
      draw();
    },
  });
  const urlsBox = h('div', { class: 'url-list stack' });
  const urlField = h('div', { class: 'field' },
    h('div', { class: 'field-head' }, urlLabel, addMultiBtn),
    urlsBox);

  let picture = isIconImage(link?.icon) ? link.icon : '';
  let pictureFill = link?.iconFill || '';
  const kind = { value: picture ? 'image' : link?.icon === 'text' ? 'text' : 'auto' };
  const fit = { value: link?.iconFit || 'cover' };
  const caption = h('input', {
    class: 'input', value: link?.iconText || '', placeholder: t('最多 4 个字符，留空使用首字', 'Up to 4 chars (blank = initial)'), maxLength: 32,
  });
  const colors = { iconBg: link?.iconBg || '', iconFg: link?.iconFg || '' };
  const preview = h('div', { class: 'icon-preview' });
  const options = h('div', { class: 'icon-options stack' });
  const status = h('p', { class: 'note icon-status', role: 'status', hidden: true });

  const validEntries = () => entries
    .map((item) => ({ url: normalizeUrl(item.url), name: item.name.trim() }))
    .filter((item) => item.url);

  const value = () => {
    const valid = validEntries();
    const keepBg = kind.value === 'text' || kind.value === 'auto' || (kind.value === 'image' && fit.value === 'contain');
    const keepText = kind.value === 'text' || kind.value === 'auto';
    return {
      id: link?.id,
      name: name.value,
      url: valid[0]?.url || '',
      ...(valid.length > 1 && { urls: valid }),
      icon: kind.value === 'image' ? picture : kind.value === 'text' ? 'text' : '',
      iconFit: fit.value,
      iconFill: pictureFill,
      iconText: keepText ? shortText(caption.value) : '',
      iconBg: keepBg ? colors.iconBg : '',
      iconFg: keepText ? colors.iconFg : '',
    };
  };

  let closed = false;
  let network;
  let lookupOpen = false;
  let assetOrigins = [];
  let approvedOrigins = [];
  let candidates = [];
  let staged;
  const fallbackMore = h('details', { class: 'icon-more' }, h('summary', { text: t('备用文字与底色', 'Fallback text & color') }));
  let dialog;
  let readingFile = false;

  const show = (message = '') => { status.textContent = message; status.hidden = !message; };

  function resetNetworkState() {
    cancelNetwork();
    assetOrigins = [];
    approvedOrigins = [];
    candidates = [];
    staged = null;
  }

  function handlePaste(index, e) {
    const raw = e.clipboardData?.getData('text') || '';
    const lines = raw.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
    if (lines.length < 2) return;
    const parsed = lines.map((line) => normalizeUrl(line)).filter(Boolean);
    if (parsed.length < 2) return;
    e.preventDefault();
    const budget = MAX_MULTI_URLS - entries.length + 1;
    const toInsert = parsed.slice(0, Math.max(1, budget)).map((url) => ({ url, name: '' }));
    entries.splice(index, 1, ...toInsert);
    resetNetworkState();
    renderUrls();
    drawOptions();
    checkCache();
    show(t(`已自动拆分为 ${toInsert.length} 个网址`, `Split into ${toInsert.length} URLs`));
  }

  function renderUrls(focusIndex = -1) {
    const multi = entries.length > 1;
    urlLabel.textContent = multi ? t('网址 · 左键全开，右键可单开', 'URLs · Left-click opens all, right-click opens one') : t('网址', 'URL');
    addMultiBtn.hidden = multi;
    name.placeholder = multi ? t('合集名称（如：早间资讯）', 'Stack name (e.g. Morning Brief)') : t('留空则显示域名', 'Leave blank to use domain');

    const focusInputs = [];
    const rows = entries.map((entry, idx) => {
      const urlInput = h('input', {
        class: 'input url-row-input',
        value: entry.url,
        placeholder: idx === 0 ? t('example.com（可粘贴多行网址自动多开）', 'example.com (paste multiple lines for a stack)') : t(`第 ${idx + 1} 个网址`, `URL #${idx + 1}`),
        spellcheck: false,
        maxLength: 8192,
        oninput: () => {
          entry.url = urlInput.value;
          if (idx === 0) resetNetworkState();
          draw();
        },
        onchange: () => checkCache(),
        onpaste: (e) => handlePaste(idx, e),
      });
      focusInputs.push(urlInput);

      if (!multi) return urlInput;

      const subName = h('input', {
        class: 'input url-row-name',
        value: entry.name,
        placeholder: t('备注名（可选）', 'Label (optional)'),
        spellcheck: false,
        maxLength: 64,
        oninput: () => { entry.name = subName.value; },
      });

      return h('div', { class: 'url-multi-row' },
        h('div', { class: 'url-multi-inputs' }, urlInput, subName),
        h('div', { class: 'url-multi-ops' },
          h('button', {
            class: 'mini-op', title: t('上移', 'Move up'), 'aria-label': t('上移', 'Move up'), disabled: idx === 0,
            onclick: () => { [entries[idx - 1], entries[idx]] = [entries[idx], entries[idx - 1]]; renderUrls(idx - 1); draw(); },
          }, svg('up')),
          h('button', {
            class: 'mini-op', title: t('下移', 'Move down'), 'aria-label': t('下移', 'Move down'), disabled: idx === entries.length - 1,
            onclick: () => { [entries[idx + 1], entries[idx]] = [entries[idx], entries[idx + 1]]; renderUrls(idx + 1); draw(); },
          }, svg('down')),
          h('button', {
            class: 'mini-op danger', title: t('移除', 'Remove'), 'aria-label': t('移除', 'Remove'),
            onclick: () => {
              entries.splice(idx, 1);
              if (idx === 0) resetNetworkState();
              renderUrls(Math.min(idx, entries.length - 1));
              drawOptions();
            },
          }, svg('close'))));
    });

    mount(urlsBox,
      rows,
      multi && h('div', { class: 'url-list-foot' },
        h('button', {
          class: 'link-btn',
          text: t(`+ 添加网址（${entries.length}/${MAX_MULTI_URLS}）`, `+ Add URL (${entries.length}/${MAX_MULTI_URLS})`),
          disabled: entries.length >= MAX_MULTI_URLS,
          onclick: () => {
            entries.push({ url: '', name: '' });
            renderUrls(entries.length - 1);
            draw();
          },
        })));

    if (focusIndex >= 0 && focusInputs[focusIndex]) focusInputs[focusIndex].focus();
    return focusInputs[0];
  }

  const draw = () => {
    preview.classList.toggle('solid-icons', state.layout.links.iconBackground === 'solid');
    const draft = value();
    const isStack = isMultiLink(draft);
    preview.classList.toggle('is-stack', isStack);
    const node = iconNode(draft, 'tile-icon', staged && kind.value === 'auto' && !isStack ? staged : null);
    mount(preview, isStack ? h('span', { class: 'tile-icon-wrap' }, node) : node);
    fromCache.disabled = !iconKey(draft.url) || !!network;
    fromSite.hidden = !canFetchSiteIcon(draft.url);
    fromSite.disabled = !!network || (provider.value === 'service' && !canUseIconService(draft.url));
    provider.disabled = !!network;
    fromSite.textContent = assetOrigins.length ? t('继续获取图标', 'Fetch linked icons') : t('开始查找', 'Find icons');
    if (dialog) dialog.primary.disabled = !!network || readingFile;
  };

  const checkCache = async (force = false) => {
    const candidate = value();
    const urls = linkUrls(candidate);
    if (kind.value !== 'auto' || !urls.length) return;
    if (force) show(t('正在读取浏览器中的图标…', 'Reading browser icon cache…'));
    await refreshIcons(urls.map((u) => ({ url: u.url })), { pixels: targetPixels(), force, knownLinks: allLinks() });
    if (closed || kind.value !== 'auto') return;
    draw();
    if (force && !network) {
      const hasAny = urls.some((u) => automaticIcon(u.url));
      show(hasAny
        ? t('已读取本地图标', 'Loaded cached icon')
        : t('本地没有图标，可以访问该网站后重试，或点击「找高清图」', 'No cached icon yet. Visit the site or click “Find HD”.'));
    }
  };

  const fromCache = h('button', { class: 'btn', text: t('刷新本地', 'Refresh cache'), onclick: () => checkCache(true) });
  const toggleLookup = h('button', {
    class: 'btn',
    text: t('找高清图', 'Find HD'),
    onclick: () => { lookupOpen = !lookupOpen; drawOptions(); },
  });

  const fromSite = h('button', {
    class: 'btn primary', text: t('开始查找', 'Find icons'),
    onclick: async () => {
      const draft = value();
      const address = draft.url;
      if (network || !canFetchSiteIcon(address)) return;
      const request = network = new AbortController();
      draw();
      show(t('正在查找可用图标…', 'Looking for high-res icons…'));
      try {
        const scope = [...new Set([...approvedOrigins, ...assetOrigins])];
        const result = await fetchSiteIcons([address], request.signal, scope, provider.value);
        if (request !== network || closed || address !== value().url) return;
        const found = siteResult(result, address);
        if (!found) {
          show(result.status === 'denied' ? t('未获得访问权限', 'Permission denied') : t('暂时无法获取图标，请稍后再试', 'Could not fetch icons right now'));
          return;
        }
        approvedOrigins = scope;
        assetOrigins = found.origins;
        candidates = [...new Map([...found.icons, ...candidates].map((icon) => [icon.data, icon])).values()]
          .sort((a, b) => iconQuality(b) - iconQuality(a)).slice(0, 4);
        if (found.icons.length && (!staged || iconQuality(found.icons[0]) > iconQuality(staged))) staged = found.icons[0];
        if (request !== network || closed || address !== value().url) return;
        const sites = assetOrigins.map((origin) => new URL(origin).hostname).join('、');
        if (sites) show(t(`网站还声明了这些图片来源：${sites}`, `Site also references icon hosts: ${sites}`));
        else if (candidates.length) {
          show(isMultiLink(draft)
            ? t('点击下方候选图标设为合集封面图', 'Click an icon below to use as the stack cover')
            : t('可点击下方候选图标并固定使用', 'Click an icon below to pin it'));
        } else {
          show(t('网站没有返回可用图标，可改用文字或图片', 'No usable icons found. Try Text or Image mode.'));
        }
      } finally {
        if (request === network) { network = null; if (!closed) drawOptions(); }
      }
    },
  });

  const chooseImage = async () => {
    const picked = await pickFile('image/*');
    if (!picked || closed || kind.value !== 'image') return;
    readingFile = true;
    draw();
    try {
      const image = picked.size <= 16 * 1024 * 1024 && await describeIcon(picked);
      if (closed || kind.value !== 'image') return;
      if (!image) { show(t('无法读取这张图片，请选择 16 MB 以内的图片', 'Could not read image. Choose one under 16 MB.')); return; }
      picture = image.data;
      pictureFill = rgbToHex(image.fill);
      show();
    } finally {
      readingFile = false;
      if (!closed) drawOptions();
    }
  };

  function swatch(key, label, initial) {
    const input = h('input', { type: 'color', value: colors[key] || initial, 'aria-label': label });
    const reset = h('button', {
      class: 'link-btn', text: t('恢复自动', 'Auto'), hidden: !colors[key],
      onclick: () => { colors[key] = ''; input.value = initial; reset.hidden = true; draw(); },
    });
    input.addEventListener('input', () => { colors[key] = input.value; reset.hidden = false; draw(); });
    return h('div', { class: 'row icon-color' }, h('span', { class: 'row-label', text: label }), input, reset);
  }

  function colorDots() {
    const customInput = h('input', {
      type: 'color', value: colors.iconBg || '#3c647e', 'aria-label': t('自定义底色', 'Custom background color'),
    });
    const resetBtn = h('button', {
      class: 'link-btn', text: t('自动', 'Auto'), hidden: !colors.iconBg,
    });
    const dotButtons = PRESET_COLORS.map((hex) => h('button', {
      class: `color-dot${colors.iconBg === hex ? ' on' : ''}`,
      style: `background:${hex}`,
      title: hex,
      'aria-label': `${t('底色', 'Color')} ${hex}`,
      onclick: () => {
        colors.iconBg = colors.iconBg === hex ? '' : hex;
        syncDots();
        draw();
      },
    }));
    const syncDots = () => {
      dotButtons.forEach((btn, i) => btn.classList.toggle('on', colors.iconBg === PRESET_COLORS[i]));
      resetBtn.hidden = !colors.iconBg;
      if (colors.iconBg) customInput.value = colors.iconBg;
    };
    customInput.addEventListener('input', (e) => {
      colors.iconBg = e.target.value;
      dotButtons.forEach((btn) => btn.classList.remove('on'));
      resetBtn.hidden = false;
      draw();
    });
    resetBtn.addEventListener('click', () => {
      colors.iconBg = '';
      customInput.value = '#3c647e';
      syncDots();
      draw();
    });
    return h('div', { class: 'row' },
      h('span', { class: 'row-label', text: t('底色', 'Fill') }),
      h('div', { class: 'color-dots' }, dotButtons, customInput, resetBtn));
  }

  function drawOptions() {
    if (kind.value === 'image') {
      mount(options,
        h('div', { class: 'icon-actions' },
          h('button', { class: 'btn', text: picture ? t('更换图片', 'Change image') : t('选择图片', 'Choose image'), onclick: chooseImage })),
        control(fit, { key: 'value', label: t('填充方式', 'Fit'), options: [['cover', t('铺满', 'Fill')], ['contain', t('完整', 'Contain')]] }, () => drawOptions()),
        fit.value === 'contain' && swatch('iconBg', t('底色', 'Fill'), '#3c647e'));
    } else if (kind.value === 'text') {
      const inkProxy = {
        get fg() { return colors.iconFg || ''; },
        set fg(v) { colors.iconFg = v; },
      };
      mount(options,
        field(t('图标文字', 'Glyph text'), caption),
        colorDots(),
        control(inkProxy, { key: 'fg', label: t('字色', 'Text'), options: [['', t('自动', 'Auto')], ['#ffffff', t('浅字', 'Light')], ['#141414', t('深字', 'Dark')]] }, draw));
    } else {
      mount(fallbackMore, fallbackMore.firstChild,
        field(t('备用文字', 'Fallback text'), caption),
        swatch('iconBg', t('底色', 'Fill'), '#3c647e'),
        swatch('iconFg', t('字色', 'Text'), '#ffffff'));

      mount(options,
        h('div', { class: 'icon-actions' }, fromCache, toggleLookup),
        lookupOpen && h('div', { class: 'icon-lookup-tray stack' },
          provider,
          providerNote,
          fromSite,
          candidates.length > 0 && h('div', { class: 'icon-candidates', 'aria-label': t('可选图标', 'Icon candidates') },
            candidates.map((icon, i) => h('button', {
              class: 'btn', title: t('固定使用此图标', 'Pin this icon'), 'aria-label': `${t('固定使用图标', 'Pin icon')} ${i + 1}`,
              onclick: () => {
                picture = icon.data;
                pictureFill = rgbToHex(icon.fill);
                kind.value = 'image';
                fit.value = icon.fullBleed ? 'cover' : 'contain';
                syncModes();
                show(t('保存后将固定使用此图标', 'This icon will be pinned when saved'));
                drawOptions();
              },
            }, h('img', { src: icon.data, alt: '' }))))),
        fallbackMore);
    }
    draw();
  }

  function cancelNetwork() {
    network?.abort();
    network = null;
  }

  let modes;
  function syncModes() {
    const next = control(kind, {
      key: 'value', label: t('图标', 'Icon'),
      options: [['auto', t('网站', 'Site')], ['text', t('文字', 'Text')], ['image', t('图片', 'Image')]],
    }, () => {
      cancelNetwork();
      show();
      drawOptions();
      checkCache();
    });
    modes?.replaceWith(next);
    modes = next;
  }
  syncModes();
  provider.addEventListener('change', () => { assetOrigins = []; approvedOrigins = []; show(); draw(); });
  name.addEventListener('input', draw);
  caption.addEventListener('input', draw);

  renderUrls();
  drawOptions();

  const stopIconUpdates = on('icon', (key) => {
    if (linkUrls(value()).some((u) => iconKey(u.url) === key)) draw();
  });

  dialog = sheet({
    title: link ? t('编辑链接', 'Edit Link') : t('添加链接', 'Add Link'),
    body: [
      urlField,
      h('div', { class: 'link-basic-fields' }, field(t('名称', 'Name'), name), field(t('所属分组', 'Group'), groupSelect)),
      h('div', { class: 'icon-editor' }, h('div', { class: 'icon-editor-head' }, preview, modes), options, status),
    ],
    onClose: () => { closed = true; cancelNetwork(); stopIconUpdates(); },
    actions: [
      { label: t('取消', 'Cancel') },
      {
        label: link ? t('保存', 'Save') : t('添加', 'Add'),
        primary: true,
        onClick: (close) => {
          const next = normalizeLink({ ...value(), slot: link?.slot });
          const destination = groups[Number(groupSelect.value)];
          if (!next) {
            toast(t('请输入有效的网址', 'Please enter a valid URL'));
            urlsBox.querySelector('.url-row-input')?.focus();
            return;
          }
          if (kind.value === 'image' && !picture) { show(t('请先选择图片', 'Please choose an image first')); return; }
          if (!state.groups.includes(destination) || !state.groups.includes(group) || (link && !group.links.includes(link))) {
            show(t('这个分组或链接已在另一标签页修改，请重新打开编辑窗口', 'This group or link changed in another tab. Reopen the editor.'));
            return;
          }
          if (link) {
            if (fixed() || group.links.some((item) => item.slot !== undefined)) saveSlots(group.links);
            if (group === destination) {
              if (link.slot !== undefined) next.slot = link.slot;
              group.links[group.links.indexOf(link)] = next;
            } else {
              group.links.splice(group.links.indexOf(link), 1);
              delete next.slot;
              destination.links.push(next);
            }
          } else {
            destination.links.push(next);
          }
          if (fixed() || destination.links.some((item) => item.slot !== undefined)) saveSlots(destination.links);
          if (kind.value === 'auto' && staged && !isMultiLink(next)) useSiteIcon(next.url, staged);
          close();
          changed();
        },
      },
    ],
  });
  (link || prefill?.url ? name : urlsBox.querySelector('.url-row-input'))?.focus();
  checkCache();
}
