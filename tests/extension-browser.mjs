// Exercise the installed v2.1 extension against real browser storage, unified Settings, and file selection.
import { readFile, mkdtemp, rm } from 'node:fs/promises';
import { resolve, join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';

const profile = await mkdtemp(join(tmpdir(), 'liubai-extension-'));
const browser = spawn(process.argv[2] || 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  ['--headless=new', '--disable-gpu', '--no-first-run', '--load-extension=' + resolve(process.argv[3] || 'liubai'), '--remote-debugging-port=0', '--window-size=1200,900', `--user-data-dir=${profile}`, 'about:blank'], { windowsHide: true, stdio: 'ignore' });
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

  const isEdge = /msedge/i.test(browser.spawnfile);
  const internal = isEdge ? 'edge://' : 'chrome://';
  await call('Page.navigate', { url: internal + 'extensions/' });
  await pause(500);
  const id = await run(`new Promise(resolve => chrome.developerPrivate.getExtensionsInfo({}, items =>
    resolve(items.find(item => item.name === '留白标签页')?.id)))`);
  assert.ok(id, 'extension installed');
  await call('Page.navigate', { url: internal + 'newtab/' });
  await pause(500);
  assert.ok(await run("!!document.querySelector('#stage .search')"), 'new tab override');
  await call('Page.navigate', { url: 'chrome-extension://' + id + '/newtab.html' });
  const until = async expression => {
    for (let i = 0; i < 80; i++) {
      if (await run(expression)) return;
      await pause(75);
    }
    throw Error('Timed out: ' + expression);
  };
  await until("document.querySelector('#stage .search')");

  // Global right-click menu simplified to 3 items: 添加链接 / 编辑布局 / 设置
  await run("document.querySelector('#stage').dispatchEvent(new MouseEvent('contextmenu',{bubbles:true}));");
  const menuItems = await run("[...document.querySelectorAll('.menu button')].map(b => b.textContent.trim())");
  assert.deepEqual(menuItems, ['添加链接', '编辑布局', '设置'], 'simplified 3-item context menu');

  // Open unified Settings → 外观
  await run("[...document.querySelectorAll('.menu button')].find(b=>b.textContent.includes('设置')).click()");
  await until("document.querySelector('.sheet .settings-tabs')");
  const tabLabels = await run("[...document.querySelectorAll('.settings-tabs button')].map(b => b.textContent.trim())");
  assert.deepEqual(tabLabels, ['外观', '偏好', '图标', '数据'], '4-tab Settings center');

  await run("document.querySelector('.sheet [data-wall=dawn]').click()");
  await until("document.documentElement.dataset.wall==='dawn'");
  await call('Page.enable');
  await call('Page.setInterceptFileChooserDialog', { enabled: true });
  const chooser = new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(Error('File picker did not open')), 5000);
    socket.addEventListener('message', function listener(event) {
      const msg = JSON.parse(event.data);
      if (msg.method !== 'Page.fileChooserOpened') return;
      clearTimeout(timeout); socket.removeEventListener('message', listener); resolve(msg.params.backendNodeId);
    });
  });
  await call('Runtime.evaluate', { expression: "document.querySelector('button[title=选择图片]').click()", userGesture: true });
  await call('DOM.setFileInputFiles', { backendNodeId: await chooser, files: [resolve('liubai/icons/icon-128.png')] });
  await until("document.querySelector('#wall-img.on')");
  const metadata = await run("JSON.parse(localStorage.getItem('liubai-device-image'))");
  assert.ok(metadata.key && metadata.preview);
  await call('Page.reload');
  await until("document.querySelector('#wall-img.on')");
  assert.equal(await run("JSON.parse(localStorage.getItem('liubai-device-image')).key"), metadata.key);

  // Switch to Settings → 偏好, verify no Baidu, pick Google, test search navigation
  const destination = new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(Error('Search navigation did not start')), 10000);
    socket.addEventListener('message', function listener(event) {
      const msg = JSON.parse(event.data);
      if (msg.method !== 'Page.frameRequestedNavigation' || !msg.params.url.startsWith('https://www.google.com/search?')) return;
      clearTimeout(timeout);
      socket.removeEventListener('message', listener);
      resolve(msg.params.url);
    });
  });
  await call('Network.enable');
  await call('Network.setBlockedURLs', { urls: ['https://www.google.com/*'] });
  await run("document.getElementById('stage').dispatchEvent(new MouseEvent('contextmenu',{bubbles:true}));[...document.querySelectorAll('.menu button')].find(b=>b.textContent.includes('设置')).click()");
  await until("document.querySelector('.sheet .settings-tabs')");
  await run("[...document.querySelectorAll('.settings-tabs button')].find(b=>b.textContent==='偏好').click()");
  await until("document.querySelector('.sheet').textContent.includes('搜索引擎')");
  assert.ok(!await run("document.querySelector('.sheet').textContent.includes('百度')"), 'no Baidu in search engines');
  await run("[...document.querySelectorAll('.sheet .seg button')].find(b=>b.textContent==='谷歌').click()");
  await until("chrome.storage.local.get('liubai').then(r=>r['liubai']?.prefs?.searchEngine==='google')");
  // Also exercise 图标 and 数据 tabs to ensure zero runtime errors
  await run("[...document.querySelectorAll('.settings-tabs button')].find(b=>b.textContent==='图标').click()");
  await run("[...document.querySelectorAll('.settings-tabs button')].find(b=>b.textContent==='数据').click()");
  await pause(120);
  await run("document.querySelector('.sheet-actions .primary').click()");

  await run("const i=document.querySelector('.search-box input');i.focus();i.value='留白 & 搜索';i.dispatchEvent(new Event('input'));i.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}))");
  const url = new URL(await destination);
  assert.equal(url.hostname, 'www.google.com');
  assert.equal(url.searchParams.get('q'), '留白 & 搜索');
  assert.deepEqual(errors, []);
  console.log('PASS: installed v2.1 extension, 3-item menu, 4-tab Settings, wallpaper preset & file chooser reload, no-Baidu search settings and navigation; zero errors.');
} finally {
  socket?.close(); browser.kill();
  await pause(500);
  if (dirname(resolve(profile)) === resolve(tmpdir())) await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
