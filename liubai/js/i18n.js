// 极轻双语引擎：默认跟随浏览器语言，支持偏好覆盖（auto / zh / en）。

function detectBrowserLocale() {
  const raw = (typeof chrome !== 'undefined' && chrome.i18n?.getUILanguage?.()) || navigator.language || 'zh-CN';
  return /^zh\b/i.test(raw) ? 'zh' : 'en';
}

let activeLocale = /^en\b/i.test(document.documentElement.lang) ? 'en' : detectBrowserLocale();

export function setLocale(pref = 'auto') {
  activeLocale = pref === 'zh' || pref === 'en' ? pref : detectBrowserLocale();
  document.documentElement.lang = activeLocale === 'en' ? 'en' : 'zh-CN';
  document.title = activeLocale === 'en' ? 'New Tab' : '新标签页';
  return activeLocale;
}

export const getLocale = () => activeLocale;
export const isEn = () => activeLocale === 'en';
export const t = (zh, en) => (activeLocale === 'en' ? en : zh);
