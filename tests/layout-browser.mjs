// Real Chromium layout, v2.2 bilingual, bug-fix, and pointer regression checks. Storage is isolated and mocked.
// Usage: node tests/layout-browser.mjs "path/to/chromium"
import { createServer } from 'node:http';
import { readFile, writeFile, mkdtemp, rm } from 'node:fs/promises';
import { resolve, extname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';

const root = resolve('liubai');
const mock = `<script>
window.chrome = { runtime: { getURL: p => location.origin + p }, i18n: { getUILanguage: () => 'zh-CN' }, permissions: {
  async request() { return false; }, async remove() { return true; }
}, storage: {
  onChanged: { addListener() {} }, local: {
    async get(k) {
      if (Array.isArray(k)) return Object.fromEntries(k.map(key => [key, JSON.parse(localStorage.getItem('test-' + key) || 'null')]));
      return { [k]: JSON.parse(localStorage.getItem('test-' + k) || 'null') };
    },
    async set(v) { for (const [k,x] of Object.entries(v)) localStorage.setItem('test-' + k, JSON.stringify(x)); },
    async remove(k) { localStorage.removeItem('test-' + k); }
  }
}};
</script>`;
const server = createServer(async (req, res) => {
  const path = resolve(root, '.' + new URL(req.url, 'http://localhost').pathname);
  if (!path.startsWith(root + '/'.replace('/', process.platform === 'win32' ? '\\' : '/'))) { res.writeHead(403).end(); return; }
  try {
    let data = await readFile(path);
    if (extname(path) === '.html') data = data.toString().replace('<head>', '<head>' + mock);
    res.setHeader('Content-Type', ({ '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html' })[extname(path)] || 'application/octet-stream');
    res.end(data);
  } catch { res.writeHead(404).end(); }
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const profile = await mkdtemp(join(tmpdir(), 'liubai-layout-'));
const browser = spawn(process.argv[2] || 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  ['--headless=new', '--disable-gpu', '--no-first-run', '--remote-debugging-port=0', '--window-size=1200,900', `--user-data-dir=${profile}`, 'about:blank'], { windowsHide: true, stdio: 'ignore' });
const pause = ms => new Promise(r => setTimeout(r, ms));
let socket;
try {
  let port;
  for (let n = 0; n < 100 && !port; n++) {
    await pause(100);
    try { port = (await readFile(join(profile, 'DevToolsActivePort'), 'utf8')).split('\n')[0]; } catch {}
  }
  assert.ok(port, 'browser debugging endpoint');
  const pages = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  socket = new WebSocket(pages.find(p => p.type === 'page').webSocketDebuggerUrl);
  await new Promise(r => socket.addEventListener('open', r, { once: true }));
  let seq = 0;
  const pending = new Map(), errors = [];
  socket.addEventListener('message', e => {
    const m = JSON.parse(e.data);
    if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails);
    if (m.id) { const job = pending.get(m.id); pending.delete(m.id); m.error ? job.reject(m.error) : job.resolve(m.result); }
  });
  const call = (method, params = {}) => new Promise((resolve, reject) => { const id = ++seq; pending.set(id, { resolve, reject }); socket.send(JSON.stringify({ id, method, params })); });
  const run = async expression => {
    const r = await call('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails));
    return r.result.value;
  };
  await call('Runtime.enable');
  await call('Page.navigate', { url: `http://127.0.0.1:${server.address().port}/newtab.html` });
  for (let n = 0; n < 100; n++) { if (await run(`!!document.querySelector('.links')`)) break; await pause(50); }
  await run(`(async () => {
    const search = await import('./js/search-settings.js');
    const store = await import('./js/store.js');
    const dom = await import('./js/dom.js');
    const settings = await import('./js/settings.js');
    const editor = await import('./js/layout.js');
    const cities = await import('./js/cities.js');
    const positions = await import('./js/link-positions.js');
    const key = 'liubai-search';
    window.searchCalls = [];
    window.createdTabs = [];
    chrome.search = { query: async request => searchCalls.push(request.text) };
    chrome.tabs = {
      getCurrent: async () => ({ index: 2 }),
      create: async (opts) => { createdTabs.push(opts); return { id: createdTabs.length }; },
      update: async (opts) => { createdTabs.push({ updated: true, ...opts }); },
    };

    // Built-in Baidu removed + custom shortcuts supported
    if (search.parseShortcut('bd hello') !== null) throw Error('bd shortcut should be removed');
    if (store.normalize({ prefs: { searchEngine: 'baidu' } }).prefs.searchEngine !== 'default') throw Error('legacy baidu must fall back to default');
    store.state.prefs.customShortcuts = [{ prefix: 'npm', label: 'npm', template: 'https://www.npmjs.com/search?q={query}' }];
    if (search.parseShortcut('npm vite')?.label !== 'npm') throw Error('custom shortcut failed');
    store.state.prefs.customShortcuts = null;
    if (search.parseShortcut('gh react')?.label !== 'GitHub') throw Error('default shortcut restore failed');

    // Bilingual city search (multi-word + international)
    if (cities.searchCities('new york')[0]?.en !== 'New York') throw Error('multi-word English city search failed');
    if (cities.searchCities('manchester')[0]?.en !== 'Manchester') throw Error('international city alias failed');

    // Cross-group fixed-position drop onto occupied slot must NOT teleport occupant back to source group
    const gA = { id: 'gA', name: 'A', links: [{ id: 'l1', url: 'https://a.example/', slot: 0 }] };
    const gB = { id: 'gB', name: 'B', links: [{ id: 'l2', url: 'https://b.example/', slot: 0 }] };
    positions.placeLink(gA.links[0], gA, gB, 0, true);
    if (gA.links.length !== 0 || gB.links.length !== 2 || gB.links[0].slot !== 0 || gB.links[1].slot !== 1) {
      throw Error('cross-group fixed drop teleported occupant: ' + JSON.stringify({ gA, gB }));
    }

    // URL detection & local math
    if (search.looksLikeUrl('3.14') || search.looksLikeUrl('1.7.1') || search.looksLikeUrl('next.js') || search.looksLikeUrl('app.css')) {
      throw Error('looksLikeUrl false positive');
    }
    if (!search.looksLikeUrl('github.com') || !search.looksLikeUrl('localhost:3000') || !search.looksLikeUrl('about:blank')) {
      throw Error('looksLikeUrl false negative');
    }
    if (search.evaluateMath('1280 * 0.5 + 10') !== '650' || search.evaluateMath('0.1 + 0.2') !== '0.3') {
      throw Error('evaluateMath failed');
    }

    // Multi-URL open ordering
    await dom.openUrls([{ url: 'https://a.example/' }, { url: 'https://b.example/' }, { url: 'https://c.example/' }], { newTab: true, active: true });
    if (createdTabs.length !== 3 || createdTabs[0].index !== 3 || !createdTabs[0].active || createdTabs[1].index !== 4 || createdTabs[1].active !== false || createdTabs[2].index !== 5) {
      throw Error('openUrls ordering failed: ' + JSON.stringify(createdTabs));
    }

    // Search history privacy & incognito
    await search.runSearch('private default');
    if ((await chrome.storage.local.get(key))[key]) throw Error('history must be opt-in');
    await chrome.storage.local.set({ [key]: { enabled: true, history: [] } });
    await search.loadSearchSettings();
    await search.runSearch('alpha'); await search.runSearch('beta'); await search.runSearch('alpha');
    if (JSON.stringify(search.recentSearches('')) !== JSON.stringify(['alpha', 'beta'])) throw Error('history ordering');
    chrome.extension = { inIncognitoContext: true };
    await search.runSearch('private incognito');
    if (search.recentSearches('').length) throw Error('incognito suggestions');
    chrome.extension.inIncognitoContext = false;
    await search.loadSearchSettings();
    if (search.recentSearches('').includes('private incognito')) throw Error('incognito persistence');
    await search.deleteSearch('alpha');
    if (search.recentSearches('').includes('alpha')) throw Error('history deletion');

    // Unified 4-tab Settings center: disable history, live switch zh <-> en, verify English UI & title
    settings.openSettings('prefs');
    const sheet = document.querySelector('.sheet');
    if (!sheet || sheet.textContent.includes('百度')) throw Error('Settings prefs should not contain Baidu');
    const histToggle = [...sheet.querySelectorAll('label.row')].find(l => l.textContent.includes('记住最近搜索'))?.querySelector('input[type=checkbox]');
    if (!histToggle || !histToggle.checked) throw Error('history toggle not found or unchecked');
    histToggle.checked = false;
    histToggle.dispatchEvent(new Event('change'));
    // Live switch to English
    [...sheet.querySelectorAll('.seg button')].find(b => b.textContent === 'English').click();
    if (document.title !== 'New Tab' || sheet.querySelector('h2').textContent !== 'Settings') {
      throw Error('Live switch to English failed');
    }
    // Switch back to Simplified Chinese
    [...sheet.querySelectorAll('.seg button')].find(b => b.textContent === '简体中文').click();
    if (document.title !== '新标签页' || sheet.querySelector('h2').textContent !== '设置') {
      throw Error('Live switch back to Chinese failed');
    }
    for (const label of ['图标', '数据', '外观']) {
      [...sheet.querySelectorAll('.settings-tabs button')].find(b => b.textContent === label).click();
    }
    sheet.querySelector('.sheet-actions .primary').click();

    // Double-click blank stage toggles focus mode; Escape exits
    document.getElementById('stage').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    if (!document.documentElement.classList.contains('focus-mode')) throw Error('focus mode did not activate');
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    if (document.documentElement.classList.contains('focus-mode')) throw Error('Escape did not exit focus mode');

    // Submenu dataset fix + quick layout switcher in global menu
    store.state.layouts.push({ name: '测试预设', layout: store.defaultLayout() });
    document.getElementById('stage').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 50, clientY: 50 }));
    if (!document.querySelector('.menu').textContent.includes('切换布局')) throw Error('quick layout switcher missing when preset saved');
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));

    editor.enterEdit();
    [...document.querySelectorAll('.toolbar button')].find(b => b.textContent === '布局').click();
    [...document.querySelectorAll('.menu-item')].find(b => b.textContent.includes('测试预设')).click();
    if (!document.querySelector('.menu-item[data-back="1"]')) throw Error('submenu back button failed to render');
    document.querySelector('.menu-item[data-back="1"]').click();
    editor.exitEdit();
    store.state.layouts = [];

    // New v2.2 visual modes + 8-handle Note boxResize
    store.state.layout.clock.font = 'serif';
    store.state.layout.search.shape = 'soft';
    store.state.layout.weather.compact = true;
    store.state.layout.tabs.surface = 'plain';
    store.state.layout.note.visible = true;
    store.state.layout.note.y = 0.6;
    store.state.note = '保持专注';
    store.state.groups[0].links.push({
      id: 'l_stack1', name: '早间工作台', url: 'https://github.com/',
      urls: [{ url: 'https://github.com/', name: 'GitHub' }, { url: 'https://example.com/', name: 'Example' }],
    });
    editor.renderAll();
    if (document.querySelector('.clock').dataset.font !== 'serif') throw Error('clock font mode failed');
    if (document.querySelector('.search').dataset.shape !== 'soft') throw Error('search shape mode failed');
    if (!document.querySelector('.weather').classList.contains('compact')) throw Error('weather compact mode failed');
    if (document.querySelector('.tabs').dataset.surface !== 'plain') throw Error('tabs plain surface failed');
    if (!document.querySelector('.tile.is-stack .stack-collage')) throw Error('multi-URL stack tile did not render');
    if (document.querySelector('.note-input')?.value !== '保持专注') throw Error('note widget did not render');
    editor.enterEdit('note');
    if (document.querySelector('.sel').dataset.resizable !== 'box') throw Error('note must expose 8-handle boxResize');
  })()`);

  // Drag Note bottom handle downward to verify independent height resize (top stays fixed!)
  const noteBefore = await run(`(() => {
    const r = document.querySelector('.note-block').getBoundingClientRect();
    const h = document.querySelector('.sel i:nth-child(8)').getBoundingClientRect();
    return { top: r.top, h: r.height, x: h.x + h.width/2, y: h.y + h.height/2 };
  })()`);
  await call('Input.dispatchMouseEvent', { type: 'mousePressed', x: noteBefore.x, y: noteBefore.y, button: 'left', clickCount: 1 });
  await call('Input.dispatchMouseEvent', { type: 'mouseMoved', x: noteBefore.x, y: noteBefore.y + 45, buttons: 1 });
  await call('Input.dispatchMouseEvent', { type: 'mouseReleased', x: noteBefore.x, y: noteBefore.y + 45, button: 'left' });
  const noteAfter = await run(`(() => {
    const r = document.querySelector('.note-block').getBoundingClientRect();
    return { top: r.top, h: r.height, fixed: document.querySelector('.note-block').classList.contains('fixed-h') };
  })()`);
  assert.ok(noteAfter.fixed && noteAfter.h > noteBefore.h + 20, 'note bottom handle resizes height');
  assert.ok(Math.abs(noteAfter.top - noteBefore.top) <= 2, 'note top anchor stays fixed during bottom resize');

  await run(`(async () => {
    const store = await import('./js/store.js'), editor = await import('./js/layout.js');
    editor.exitEdit();
    store.state.layout.note.visible = false;
    store.state.layout.note.height = 0;
    store.state.layout.clock.font = 'sans';
    store.state.layout.search.shape = 'pill';
    store.state.layout.tabs.surface = 'glass';
    store.state.groups[0].links = [];
    editor.renderAll();
  })()`);

  await pause(120);
  assert.equal(await run(`JSON.parse(localStorage.getItem('test-liubai-search')).history.length`), 0, 'disabling history clears records');

  // Search viewport, upward suggestions & 8-handle resize
  await run(`(async () => {
    const store = await import('./js/store.js'), layout = await import('./js/layout.js');
    Object.assign(store.state.layout.search, { x: .5, y: .94, width: 60, height: 4.1 });
    layout.renderAll();
    const input = document.querySelector('.search input'); input.value = 'test'; input.focus(); input.dispatchEvent(new Event('input'));
    const suggestions = document.querySelector('.suggest');
    if (!suggestions.classList.contains('above')) throw Error('bottom search must open upward');
    const rect = document.querySelector('.search').getBoundingClientRect();
    if (rect.left < 0 || rect.right > innerWidth) throw Error('search outside viewport');
    input.blur(); layout.enterEdit('search');
    if (document.querySelector('.sel').dataset.resizable !== 'box') throw Error('search resize controls');
  })()`);
  const resize = await run(`(() => { const r = document.querySelector('.sel i:nth-child(8)').getBoundingClientRect(); return { x: r.x+r.width/2, y:r.y+r.height/2 }; })()`);
  await call('Input.dispatchMouseEvent', { type: 'mousePressed', ...resize, button: 'left', clickCount: 1 });
  await call('Input.dispatchMouseEvent', { type: 'mouseMoved', x: resize.x, y: resize.y-12, buttons: 1 });
  await call('Input.dispatchMouseEvent', { type: 'mouseReleased', x: resize.x, y: resize.y-12, button: 'left' });
  assert.ok(await run(`import('./js/store.js').then(m => m.state.layout.search.height < 4.1 && m.state.layout.search.width === 60)`), 'height handle changes height independently');
  const geometry = () => run(`(() => {
    const r = document.querySelector('.search').getBoundingClientRect();
    const h = document.querySelector('.sel i:nth-child(4)').getBoundingClientRect();
    return { left:r.left, top:r.top, w:r.width, h:r.height, x:h.x+h.width/2, y:h.y+h.height/2,
      font:getComputedStyle(document.querySelector('.search input')).fontSize };
  })()`);
  const before = await geometry();
  await call('Input.dispatchMouseEvent', { type:'mousePressed', x:before.x, y:before.y, button:'left', clickCount:1 });
  await call('Input.dispatchMouseEvent', { type:'mouseMoved', x:before.x-22, y:before.y+5, buttons:1 });
  await call('Input.dispatchMouseEvent', { type:'mouseReleased', x:before.x-22, y:before.y+5, button:'left' });
  const after = await geometry();
  assert.ok(Math.abs(before.left-after.left)<=1 && Math.abs(before.top-after.top)<=1, 'opposite corner stays fixed');
  assert.ok(Math.abs(before.w-after.w-22)<=1 && Math.abs(after.h-before.h-5)<=1, 'corner follows pointer on both axes');
  assert.equal(after.font,before.font,'resizing preserves font size');
  await run(`import('./js/layout.js').then(m => m.exitEdit())`);

  // Drag-to-merge regression test: immediately upgrades tile to .is-stack .stack-collage & supports Undo!
  await run(`(async () => {
    const store = await import('./js/store.js'), layout = await import('./js/layout.js');
    const s = structuredClone(store.state);
    s.groups = [{ id: 'g1', name: '常用', links: [
      { id: 'la', name: 'Alpha', url: 'https://alpha.example/' },
      { id: 'lb', name: 'Beta', url: 'https://beta.example/' },
    ] }];
    s.layout.links.arrangement = 'auto';
    await store.replaceState(s);
    store.local.active = 0;
    layout.renderAll();
  })()`);
  await pause(80);
  const mergePts = await run(`(() => {
    const [a, b] = [...document.querySelectorAll('.tile')].map(n => n.getBoundingClientRect());
    return { ax: a.left + a.width/2, ay: a.top + a.height/2, bx: b.left + b.width/2, by: b.top + b.height/2 };
  })()`);
  await call('Input.dispatchMouseEvent', { type: 'mousePressed', x: mergePts.ax, y: mergePts.ay, button: 'left', clickCount: 1 });
  await call('Input.dispatchMouseEvent', { type: 'mouseMoved', x: mergePts.bx, y: mergePts.by, buttons: 1 });
  await pause(480);
  await call('Input.dispatchMouseEvent', { type: 'mouseReleased', x: mergePts.bx, y: mergePts.by, button: 'left', clickCount: 1 });
  await pause(100);
  assert.ok(await run(`!!document.querySelector('.tile.is-stack .stack-collage')`), 'drag merge immediately renders stack collage DOM');
  assert.equal(await run(`document.querySelector('.toast .link-btn')?.textContent`), '撤销', 'merge shows Undo toast');
  await run(`document.querySelector('.toast .link-btn').click()`);
  await pause(80);
  assert.equal(await run(`document.querySelectorAll('.tile').length`), 2, 'undo merge restores both links');

  // Fixed grid, pointer drop, link editor, and reload persistence
  await run(`(async () => {
    window.store = await import('./js/store.js'); window.layout = await import('./js/layout.js');
    const defaults = store.defaultLayout();
    if (defaults.links.align !== 'center' || defaults.links.iconBackground !== 'solid' || defaults.links.iconPad !== 'normal') throw Error('wrong defaults');
    await document.fonts.load('200 80px "Liubai Clock"');
    if (!document.fonts.check('200 80px "Liubai Clock"')) throw Error('clock font unavailable');
    const canvas = document.createElement('canvas'); canvas.width=400; canvas.height=100;
    const ctx=canvas.getContext('2d');
    const samples=[200,400,600].map(weight=>{ctx.clearRect(0,0,400,100);ctx.font=weight+' 80px "Liubai Clock"';ctx.fillText('12:34',0,80);return canvas.toDataURL();});
    if (new Set(samples).size!==3) throw Error('clock weights indistinguishable');
    const s = store.state;
    s.groups = [{name:'A',links:Array.from({length:60},(_,i)=>({url:'https://example.com/'+i,name:'Link '+i,icon:'text',slot:i}))}, {name:'B',links:[]}];
    Object.assign(s.layout.links,{arrangement:'fixed',columns:6,y:.1,scale:1});
    for (const key of ['clock','date','search','weather']) s.layout[key].visible=false;
    await store.replaceState(s);
    store.local.active=0; layout.renderAll();
  })()`);
  await pause(100);
  assert.equal(await run(`getComputedStyle(document.querySelector('.links')).scrollbarWidth`), 'none');
  assert.equal(await run(`document.querySelector('.grid').style.getPropertyValue('--rows')`), '10');
  await run(`window.area=document.querySelector('.links'); area.scrollTop=350; window.oldNodes=[...area.querySelectorAll('.tile')];`);
  await pause(50);
  const top = await run('area.scrollTop');
  const coords = await run(`(() => {const a=oldNodes.find(n=>{const r=n.getBoundingClientRect(),b=area.getBoundingClientRect();return r.top>b.top+30&&r.bottom<b.bottom-30});const r=a.getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2,dx:parseFloat(getComputedStyle(area.firstChild).columnGap)+r.width};})()`);
  await call('Input.dispatchMouseEvent', { type: 'mousePressed', x: coords.x, y: coords.y, button: 'left', clickCount: 1 });
  await call('Input.dispatchMouseEvent', { type: 'mouseMoved', x: coords.x+coords.dx, y: coords.y, buttons: 1 });
  await call('Input.dispatchMouseEvent', { type: 'mouseReleased', x: coords.x+coords.dx, y: coords.y, button: 'left', clickCount: 1 });
  await pause(100);
  assert.equal(await run('area.scrollTop'), top, 'drop keeps viewport');
  assert.ok(await run('oldNodes.every(n=>n.isConnected)'), 'drop retains all tile nodes');
  assert.ok(await run('store.state.groups[0].links.some((l,i)=>l.slot!==i)'), 'pointer drop changed positions');
  await run(`document.querySelectorAll('.tab')[1].click(); document.querySelectorAll('.tab')[0].click()`);
  await pause(100);
  assert.equal(await run('area.scrollTop'), top, 'group return restores viewport');
  await run(`Object.assign(store.state.layout.links,{gap:1.6,radius:30}); layout.renderAll()`);
  assert.equal(await run('area.scrollTop'), top, 'style adjustment keeps viewport');

  // Zero-nesting Link Editor checks
  await run(`const tile=area.querySelector('.tile'); tile.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,clientX:100,clientY:100})); [...document.querySelectorAll('.menu-item')].find(n=>n.textContent.includes('编辑')).click()`);
  for (let n = 0; n < 40; n++) { if (await run(`!!document.querySelector('.sheet')`)) break; await pause(25); }
  assert.ok(await run(`!document.querySelector('.sheet').textContent.includes('false')`), 'no leaked false text in link editor');
  assert.equal(await run(`document.querySelectorAll('.sheet details details').length`), 0, 'zero nested details');
  assert.equal(await run(`document.querySelectorAll('.sheet details[open]').length`), 0, 'no open details by default');
  assert.ok(await run(`document.querySelectorAll('.sheet .color-dot').length === 8`), '8 preset color dots in text mode');
  await run(`[...document.querySelectorAll('.sheet button')].find(n=>n.textContent==='图片').click()`);
  assert.equal(await run(`document.querySelectorAll('.sheet .icon-color').length`), 0, 'cover image mode hides unused bg color');
  await run(`[...document.querySelectorAll('.sheet button')].find(n=>n.textContent==='完整').click()`);
  assert.equal(await run(`document.querySelectorAll('.sheet .icon-color').length`), 1, 'contain image mode shows bg color');
  if (process.env.LIUBAI_SCREENSHOT) {
    const shot = await call('Page.captureScreenshot', { format: 'png' });
    await writeFile(process.env.LIUBAI_SCREENSHOT, Buffer.from(shot.data, 'base64'));
  }
  await run(`[...document.querySelectorAll('.sheet-actions button')].find(n=>n.textContent==='取消').click()`);

  // New row exposure & cross-group drop persistence
  await run(`area.scrollTop=area.scrollHeight`);
  const bottom = await run(`(() => {const a=[...area.querySelectorAll('.tile')].find(n=>{const r=n.getBoundingClientRect(),b=area.getBoundingClientRect();return r.top>b.top+30&&r.bottom<b.bottom-30});const r=a.getBoundingClientRect(),b=area.getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2,end:b.bottom-8};})()`);
  await call('Input.dispatchMouseEvent', { type: 'mousePressed', x: bottom.x, y: bottom.y, button: 'left', clickCount: 1 });
  await call('Input.dispatchMouseEvent', { type: 'mouseMoved', x: bottom.x, y: bottom.end, buttons: 1 });
  await pause(50);
  assert.ok(await run(`area.classList.contains('drag-extend')`), 'edge exposes new row');
  await call('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await call('Input.dispatchMouseEvent', { type: 'mouseReleased', x: bottom.x, y: bottom.end, button: 'left' });
  assert.ok(await run(`!area.classList.contains('drag-extend') && !document.querySelector('.ghost')`), 'cancel clears temporary row and ghost');
  const cross = await run(`(() => {const b=area.getBoundingClientRect();const a=[...area.querySelectorAll('.tile')].find(n=>{const r=n.getBoundingClientRect();return r.top>b.top+20&&r.bottom<b.bottom-20});const r=a.getBoundingClientRect(),t=document.querySelectorAll('.tab')[1].getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2,tx:t.left+t.width/2,ty:t.top+t.height/2};})()`);
  await call('Input.dispatchMouseEvent', { type: 'mousePressed', x: cross.x, y: cross.y, button: 'left', clickCount: 1 });
  await call('Input.dispatchMouseEvent', { type: 'mouseMoved', x: cross.tx, y: cross.ty, buttons: 1 });
  await pause(550);
  assert.ok(await run(`area.querySelector('.empty') !== null`), 'hover enters empty destination');
  const target = await run(`(() => {const r=area.firstChild.getBoundingClientRect();return {x:r.left+30,y:r.top+30};})()`);
  await call('Input.dispatchMouseEvent', { type: 'mouseMoved', ...target, buttons: 1 });
  await call('Input.dispatchMouseEvent', { type: 'mouseReleased', ...target, button: 'left', clickCount: 1 });
  assert.deepEqual(await run('store.state.groups.map(g=>g.links.length)'), [59,1], 'cross-group drop commits once');
  await pause(300);
  await call('Page.reload');
  await pause(500);
  assert.deepEqual(await run(`import('./js/store.js').then(m=>m.state.groups.map(g=>g.links.length))`), [59,1], 'positions persist on reload');
  assert.deepEqual(errors, [], 'no uncaught browser exceptions');
  console.log('PASS: v2.2 bilingual live switch, custom shortcuts, bilingual cities, 8-handle note boxResize, focus mode, quick layout switcher, drag-merge collage + undo, fixed cross-group safety, link editor & reload; zero uncaught exceptions.');
} finally {
  socket?.close(); browser.kill(); server.close();
  await pause(500);
  await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {});
}
