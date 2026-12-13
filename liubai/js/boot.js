// 在第一帧绘制之前同步执行：恢复语言、标题、主题、昼夜壁纸预览、模糊参数与页面字色，实现真正零闪烁。
(function () {
  var root = document.documentElement;
  var read = function (key) {
    try { return JSON.parse(localStorage.getItem(key)) || {}; } catch (e) { return {}; }
  };
  var look = read('liubai-device-look');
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
  var activePhoto = theme === 'dark' && photoDark.preview ? photoDark : photo;
  var image = look.wallpaper === 'image' && activePhoto.preview ? activePhoto : null;

  root.dataset.theme = theme;
  root.dataset.wall = image ? 'image' : (look.wallpaper || 'mist');

  if (image) {
    root.style.setProperty('--wall-preview', 'url("' + image.preview + '")');
    root.style.setProperty('--dim', Number.isFinite(look.dim) ? look.dim : .15);
    root.style.setProperty('--blur', (Number.isFinite(look.blur) ? look.blur : 0) + 'px');
  }

  var inkCache = look.inkCache && look.inkCache[theme];
  if (inkCache && inkCache.ink) {
    root.style.setProperty('--page-ink', inkCache.ink);
    root.style.setProperty('--ink-shadow', inkCache.shadow || 'none');
  }
})();
