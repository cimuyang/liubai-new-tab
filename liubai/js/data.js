// 导入与导出：收藏夹导入、备份与恢复（含 v1 旧格式兼容）。全部在本地完成。

import { DATA_VERSION, state, save, local, normalize, replaceState } from './store.js';
import { h, svg, normalizeUrl, hostOf, pickFile, emit, today, uid } from './dom.js';
import { t } from './i18n.js';
import { sheet, confirm, toast, control } from './ui.js';
import { saveSlots } from './link-positions.js';

export const countLinks = (data) => (data?.groups || []).reduce((n, g) => n + (g?.links?.length || 0), 0);

/** 兼容 v1 备份格式（已从首屏 store.js 剥离，仅在导入旧备份文件时按需执行）。 */
function fromV1Backup(old) {
  const list = (v) => (Array.isArray(v) ? v : []);
  const layout = (blocks) => Object.fromEntries(Object.entries(blocks || {}).map(([id, b]) => [id, {
    ...b, visible: b?.on, scale: b?.s,
    ...(id === 'clock' && { hour24: b?.h24 }),
    ...(id === 'search' && { width: b?.w }),
    ...(id === 'links' && { columns: b?.cols, newTab: b?.newtab }),
  }]));
  return {
    appearance: { theme: old.theme, wallpaper: old.wallpaper?.type === 'image' ? 'image' : 'mist', dim: old.wallpaper?.dim, blur: old.wallpaper?.blur },
    layout: layout(old.blocks),
    layouts: list(old.snapshots).filter(Boolean).map((s) => ({ name: s.name, layout: layout(s.blocks) })),
    groups: list(old.groups).filter(Boolean).map((g) => ({
      name: g.name,
      links: list(old.links).filter((l) => l && l.group === g.id).map((l) => ({
        name: l.name, url: l.url, icon: l.icon?.type === 'custom' ? l.icon.data : l.icon?.type === 'letter' ? 'letter' : '',
      })),
    })),
  };
}

// ───────── 备份 ─────────
export function exportBackup(data = state) {
  const { version, ...content } = data;
  const backup = { format: 'liubai-backup', version, exported: today(), ...content };
  const url = URL.createObjectURL(new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' }));
  h('a', { href: url, download: `${t('留白备份', 'liubai-backup')} ${today()}.json` }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  toast(t('备份已保存到下载文件夹', 'Backup saved to Downloads'));
}

export async function restoreBackupData(data) {
  try {
    await replaceState(data);
    emit('data');
    toast(state.appearance.wallpaper === 'image' && !local.image
      ? t('已恢复设置。请重新选择壁纸图片。', 'Settings restored. Please re-select your wallpaper image.')
      : t('已恢复', 'Restored'));
  } catch {
    toast(t('无法写入备份，当前设置仍可使用', 'Could not write backup. Current settings remain intact.'));
  }
}

export async function restoreFromFile(onSuccess) {
  const picked = await pickFile('.json,application/json');
  if (!picked) return;
  if (picked.size > 16 * 1024 * 1024) { toast(t('备份文件超过 16 MB，无法导入', 'Backup exceeds 16 MB limit')); return; }
  const raw = await picked.text().then(JSON.parse).catch(() => null);
  if (raw?.format !== 'liubai-backup') { toast(t('这不是留白的备份文件', 'Not a valid Liubai backup file')); return; }
  if (raw.version > DATA_VERSION) { toast(t('请更新留白后再恢复这份备份', 'Update Liubai before restoring this newer backup')); return; }
  const validGroups = Array.isArray(raw.groups) && raw.groups.every((group) => group && typeof group === 'object');
  const validLinks = validGroups && (raw.blocks ? Array.isArray(raw.links) : raw.groups.every((group) => Array.isArray(group.links)));
  if (!validLinks) { toast(t('备份的分组或链接格式有误', 'Invalid groups or links in backup')); return; }
  const data = raw.blocks ? fromV1Backup(raw) : raw;
  const normalized = normalize(data);
  const count = countLinks(normalized);
  const skipped = (raw.blocks ? raw.links.length : countLinks(raw)) - count;
  const date = typeof raw.exported === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw.exported) ? raw.exported : t('日期未知', 'Unknown date');
  confirm({
    title: t('恢复这份备份？', 'Restore this backup?'),
    note: t(
      `${date}，共 ${count} 个可恢复链接。${skipped > 0 ? `将跳过 ${skipped} 个无效链接。` : ''}当前的链接、分组、布局、偏好与便笺将被替换。`,
      `${date} · ${count} link(s) to restore.${skipped > 0 ? ` ${skipped} invalid link(s) will be skipped.` : ''} Current links, groups, layout, preferences, and note will be replaced.`,
    ),
    label: t('恢复', 'Restore'),
    onConfirm: async () => { await restoreBackupData(normalized); onSuccess?.(); },
  });
}

// ───────── 收藏夹 ─────────
/** 点击时才申请收藏夹权限，用完立即归还。 */
export async function importBookmarks() {
  const access = { permissions: ['bookmarks'] };
  let granted = false;
  try {
    granted = await chrome.permissions.request(access);
    if (!granted) { toast(t('没有获得读取收藏夹的权限', 'Bookmarks permission not granted')); return; }
    const [root] = await chrome.bookmarks.getTree();
    pickBookmarks(root?.children || []);
  } catch {
    toast(t('无法读取浏览器收藏夹', 'Could not read browser bookmarks'));
  } finally {
    if (granted) await chrome.permissions.remove(access).catch(() => {});
  }
}

function merge(groups) {
  const blank = state.groups.length === 1 && !state.groups[0].links.length && state.groups[0];
  let added = 0;
  for (const { name, links } of groups) {
    let target = state.groups.find((g) => g.name === name);
    if (!target) state.groups.push(target = { id: uid('g'), name, links: [] });
    const known = new Set(target.links.map((l) => l.url));
    const usesSlots = state.layout.links.arrangement === 'fixed' || target.links.some((l) => l.slot !== undefined);
    for (const link of links) {
      if (known.has(link.url)) continue;
      known.add(link.url);
      const { slot, ...entry } = link;
      target.links.push({ id: uid('l'), ...entry });
      added++;
    }
    if (usesSlots) saveSlots(target.links);
  }
  if (blank && !blank.links.length && state.groups.length > 1) state.groups = state.groups.filter((g) => g !== blank);
  save(true);
  emit('data');
  return added;
}

function pickBookmarks(roots) {
  const checked = new Set();
  const leafBoxes = new Map();
  const folderBoxes = [];
  const usable = (node) => !!normalizeUrl(node.url);
  const leaves = (node) => (node.url ? (usable(node) ? [node] : []) : (node.children || []).flatMap(leaves));
  const options = { byFolder: true };
  let dialog = null;

  const sync = () => {
    for (const [id, box] of leafBoxes) box.checked = checked.has(id);
    for (const { box, ids } of folderBoxes) {
      const n = ids.filter((id) => checked.has(id)).length;
      box.checked = n > 0 && n === ids.length;
      box.indeterminate = n > 0 && n < ids.length;
    }
    if (!dialog) return;
    dialog.primary.textContent = checked.size ? t(`导入 ${checked.size} 个`, `Import (${checked.size})`) : t('导入', 'Import');
    dialog.primary.disabled = !checked.size;
  };
  const check = (ids, on) => { for (const id of ids) { if (on) checked.add(id); else checked.delete(id); } sync(); };

  function row(node, open = false) {
    const box = h('input', { type: 'checkbox' });
    if (node.url) {
      if (!usable(node)) return null;
      box.addEventListener('change', () => check([node.id], box.checked));
      leafBoxes.set(node.id, box);
      return h('label', { class: 'tree-row' },
        h('span', { class: 'twist' }), box,
        h('span', { class: 'tree-name', text: node.title || hostOf(node.url) }),
        h('span', { class: 'tree-meta', text: hostOf(node.url) }));
    }
    const ids = leaves(node).map((n) => n.id);
    if (!ids.length) return null;
    const kids = h('div', { class: 'tree-kids', hidden: true });
    const twist = h('button', { class: 'twist' }, svg('chevron'));
    const expand = () => {
      if (!kids.children.length) {
        kids.append(...node.children.map((child) => row(child)).filter(Boolean));
        sync();
      }
      kids.hidden = !kids.hidden;
      twist.classList.toggle('open', !kids.hidden);
    };
    box.addEventListener('change', () => check(ids, box.checked));
    folderBoxes.push({ box, ids });
    twist.addEventListener('click', expand);
    if (open) expand();
    return h('div', null,
      h('div', { class: 'tree-row folder' }, twist, box,
        h('span', { class: 'tree-name', text: node.title || t('未命名文件夹', 'Untitled Folder'), onclick: expand }),
        h('span', { class: 'tree-meta', text: `${ids.length}` })),
      kids);
  }

  function run(close) {
    const groups = new Map();
    const fallbackGroup = (state.groups[local.active] || state.groups[0])?.name || t('常用', 'Home');
    const visit = (node, folder) => {
      if (!node.url) { for (const child of node.children || []) visit(child, node.title || folder); return; }
      if (!checked.has(node.id)) return;
      const name = options.byFolder ? folder : fallbackGroup;
      if (!groups.has(name)) groups.set(name, { name, links: [] });
      groups.get(name).links.push({ name: (node.title || '').slice(0, 256), url: normalizeUrl(node.url) });
    };
    for (const root of roots) visit(root, t('收藏夹', 'Bookmarks'));
    close();
    const added = merge([...groups.values()]);
    toast(added ? t(`已导入 ${added} 个链接`, `Imported ${added} link(s)`) : t('这些链接已经全部导入过了', 'All selected links already exist'));
  }

  dialog = sheet({
    title: t('从收藏夹导入', 'Import Bookmarks'),
    note: t('勾选要放到标签页上的收藏。这是一次性复制，之后不会再读取收藏夹。', 'Select bookmarks to copy once. Bookmarks access is revoked immediately afterward.'),
    body: [
      h('div', { class: 'tree' }, roots.map((root, i) => row(root, i === 0)).filter(Boolean)),
      control(options, { key: 'byFolder', label: t('按文件夹建立分组', 'Create groups by folder') }, () => {}),
    ],
    actions: [{ label: t('取消', 'Cancel') }, { label: t('导入', 'Import'), primary: true, onClick: run }],
  });
  sync();
}
