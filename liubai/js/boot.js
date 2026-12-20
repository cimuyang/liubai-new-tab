// 在样式表应用之前同步执行：恢复语言、主题、壁纸主色兜底、预览图、模糊开关与页面字色，实现真正零闪烁。
(function () {
  var root = document.documentElement;
  var read = function (key) {
    try { return JSON.parse(localStorage.getItem(key)); } catch (e) { return null; }
  };
  var look = read('liubai-device-look') || {};
  var browserLang = (window.chrome && chrome.i18n && chrome.i18n.getUILanguage)
    ? chrome.i18n.getUILanguage()
    : (navigator.language || 'zh-CN');
  var lang = look.language === 'zh' || look.language === 'en'
    ? look.language
    : (/^zh\b/i.test(browserLang) ? 'zh' : 'en');
  root.lang = lang === 'en' ? 'en' : 'zh-CN';
  document.title = lang === 'en' ? 'New Tab' : '新标签页';

  var theme = look.theme === 'light' || look.theme === 'dark'
    ? look.theme
    : (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
  var photo = read('liubai-device-image');
  var photoDark = read('liubai-device-imageDark');
  var activePhoto = theme === 'dark' && photoDark && photoDark.preview ? photoDark : photo;
  var image = look.wallpaper === 'image' && activePhoto && activePhoto.preview ? activePhoto : null;
  var blur = image && Number.isFinite(look.blur) && look.blur > 0 ? look.blur : 0;

  root.dataset.theme = theme;
  root.dataset.wall = image ? 'image' : (look.wallpaper || 'mist');
  root.dataset.blur = blur > 0 ? '1' : '0';

  if (image) {
    if (image.avg) root.style.setProperty('--wall-fallback', image.avg);
    root.style.setProperty('--wall-preview', 'url("' + image.preview + '")');
    root.style.setProperty('--dim', Number.isFinite(look.dim) ? look.dim : .15);
    root.style.setProperty('--blur', blur + 'px');
  }

  var inkCache = look.inkCache && look.inkCache[theme];
  if (inkCache && inkCache.ink) {
    root.style.setProperty('--page-ink', inkCache.ink);
    root.style.setProperty('--ink-shadow', inkCache.shadow || 'none');
  }

  // 共享已解析缓存给主模块，避免重复 JSON.parse 大字符串，并供首屏 0ms 同步呈现图标
  window.__LIUBAI_BOOT__ = {
    t0: performance.now(),
    look: look,
    image: photo,
    imageDark: photoDark,
    activeIcons: read('liubai-device-activeIcons'),
    iconSnap: read('liubai-device-iconSnap'),
    inkApplied: inkCache || null,
  };
})();
