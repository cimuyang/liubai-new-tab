// 必应壁纸服务（按需加载）：
// 1. 点击另一张缩略图立即中断上次未完成下载；关闭弹窗时不中断刚选中的落盘下载；
// 2. 0ms 先把缩略图推进 --wall-preview；
// 3. 会话内缓存已下载的必应原图 Blob，反复对比切换完全零延迟。

import { state, save, local, saveLocal } from './store.js';
import { today } from './dom.js';
import { isEn, t } from './i18n.js';
import { toast } from './ui.js';
import { setImage, previewWallpaper, applyAppearance } from './wallpaper.js';

export const BING = 'https://www.bing.com';
export const BING_ACCESS = { origins: [`${BING}/*`] };

export function bingNote(mode) {
  if (mode === 'manual') {
    return t('只有点击「浏览近期壁纸」时才连接必应。连接不带账号信息，图片下载后保存在本机。',
      'Connects to Bing only when you browse recent wallpapers. No account data sent; images are saved locally.');
  }
  if (mode === 'daily') {
    return t('每天第一次打开时连接必应一次，换成当天的壁纸。连接不带账号信息，图片保存在本机。',
      'Connects to Bing once a day on first open to apply today’s wallpaper. No account data sent; saved locally.');
  }
  return t('关闭时，不会与必应产生任何连接。', 'When off, no network requests are made to Bing.');
}

const blobCache = new Map();
let activeAbort = null;
let selectionRevision = 0;

export function bumpBingSelection() {
  selectionRevision++;
  activeAbort?.abort();
  activeAbort = null;
}

/** 关闭设置弹窗时释放空闲原图缓存，但不掐断用户刚主动选中的正在下载任务。 */
export function clearBingCache({ abort = false } = {}) {
  if (abort) {
    activeAbort?.abort();
    activeAbort = null;
  }
  blobCache.clear();
}

export async function bingFetch(path, externalSignal = null) {
  const url = new URL(path, BING);
  if (url.origin !== BING) throw new Error(t('非必应地址', 'Invalid Bing URL'));
  const timeout = AbortSignal.timeout(30000);
  const signal = externalSignal ? AbortSignal.any([externalSignal, timeout]) : timeout;
  const res = await fetch(url, { credentials: 'omit', referrerPolicy: 'no-referrer', signal });
  if (!res.ok) throw new Error(`Bing HTTP ${res.status}`);
  return res;
}

export async function bingList(pages = [0, 7], count = 8) {
  const mkt = isEn() ? 'en-US' : 'zh-CN';
  const lists = await Promise.all(
    pages.map(async (idx) => (await (await bingFetch(`/HPImageArchive.aspx?format=js&idx=${idx}&n=${count}&mkt=${mkt}`)).json()).images),
  );
  const seen = new Set();
  return lists.flat()
    .filter((i) => !seen.has(i.startdate) && seen.add(i.startdate))
    .map((i) => ({ base: i.urlbase, credit: `${i.title} · ${i.copyright}` }));
}

export async function useBing(item, { instant = false } = {}) {
  activeAbort?.abort();
  const ctrl = activeAbort = new AbortController();
  const revision = ++selectionRevision;
  const prevImage = local.image;
  const prevMode = state.appearance.bing;

  if (instant && item.thumb) previewWallpaper(item.thumb);

  const size = screen.width * devicePixelRatio > 1920 ? 'UHD' : '1920x1080';
  const path = `${item.base}_${size}.jpg`;
  let blob = blobCache.get(path);
  try {
    if (!blob) {
      blob = await (await bingFetch(path, ctrl.signal)).blob();
      if (blobCache.size > 16) blobCache.delete(blobCache.keys().next().value);
      blobCache.set(path, blob);
    }
    if (revision !== selectionRevision || ctrl.signal.aborted) return false;
    const valid = () => revision === selectionRevision && (instant || (local.image === prevImage && state.appearance.bing === prevMode));
    return await setImage(blob, item.credit, valid, 'image');
  } catch (err) {
    if (ctrl.signal.aborted) {
      if (instant && revision === selectionRevision) applyAppearance(true);
      return false;
    }
    if (instant) applyAppearance(true);
    throw err;
  } finally {
    if (activeAbort === ctrl) activeAbort = null;
  }
}

/** 「每日自动」：每天最多联网一次；失败后一小时内不重试。 */
export async function dailyBing(force = false) {
  if (state.appearance.bing !== 'daily') return;
  if (!force && (local.bingDay === today() || Date.now() - local.bingTry < 36e5)) return;
  const revision = selectionRevision;
  if (!await chrome.permissions.contains(BING_ACCESS)) { state.appearance.bing = 'off'; save(); return; }
  local.bingTry = Date.now();
  saveLocal('bingTry');
  try {
    const item = (await bingList([0], 1))[0];
    if (!item || revision !== selectionRevision || state.appearance.bing !== 'daily') return;
    if (!await useBing(item)) return;
    local.bingDay = today();
    local.bingTry = 0;
    saveLocal('bingDay', 'bingTry');
  } catch (error) {
    if (force) toast(error.message || t('暂时无法更新必应壁纸', 'Unable to update Bing wallpaper'));
  }
}
