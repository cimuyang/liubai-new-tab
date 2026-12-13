# 浏览器回归检查

在仓库根目录使用 Node.js 24 运行：

```powershell
# 布局、交互、搜索、多址合集与便笺回归
node tests/layout-browser.mjs

# 真实加载未打包扩展、存储、壁纸与搜索跳转回归
node tests/extension-browser.mjs

# 或指定 Chromium / Chrome for Testing 路径
node tests/layout-browser.mjs "C:\path\to\chrome.exe"
```

- `tests/layout-browser.mjs` 使用独立临时配置和模拟存储验证搜索过滤、纯本地计算、多址顺序打开、搜索历史隐私、固定网格与拖拽重排、多址叠影渲染与便笺组件。
- `tests/extension-browser.mjs` 实际加载 `liubai` 扩展目录，验证新标签页接管、外观壁纸上传与刷新持久化、搜索引擎写入与真实导航拦截。
- 注意：新版 Chrome 正式版移除了 `--load-extension` 命令行开关，在 Chrome 侧跑 `extension-browser.mjs` 请使用 Chrome for Testing 或 Edge。
