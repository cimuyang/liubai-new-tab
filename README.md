# 留白标签页

极简、本地、私密的浏览器新标签页扩展，适用于 Microsoft Edge 和 Chrome。

![](宣传图.png)

[Edge 商店安装](https://microsoftedge.microsoft.com/addons/detail/%E7%95%99%E7%99%BD%E6%A0%87%E7%AD%BE%E9%A1%B5/dnagbmdmkdbnogjjbmpmfonkhkdbkejg) · [English](#english) · [视频教程](https://www.bilibili.com/video/BV1mNWu6PEvJ/?share_source=copy_web&vd_source=891d3d0cfea22ff4b68d6fe8d1bf8acd)

## 特点

- **自由布局**：时间、日期、搜索、天气、链接、分组、便笺，每个组件都能自由拖动与缩放，带吸附、对齐线、撤销和多套布局预设。
- **一标签多开**：一个图标收纳多个网址，自动呈现 2×2 叠影拼贴；左键一键全开，右键随时单开或复制全部网址。
- **沉浸留白**：双击空白处淡出干扰，只留壁纸与时间；支持昼夜配对壁纸、自动字色对比度与零闪烁首帧渲染。
- **默认不联网**：没有账号、统计和后台进程，零额外权限，所有数据只存在本机。
- **轻与双语**：原生 HTML / CSS / JavaScript，无依赖，无构建步骤，内置简体中文与 English。

## 安装

- **Microsoft Edge 商店**：打开 [留白标签页 - Microsoft Edge Addons](https://microsoftedge.microsoft.com/addons/detail/%E7%95%99%E7%99%BD%E6%A0%87%E7%AD%BE%E9%A1%B5/dnagbmdmkdbnogjjbmpmfonkhkdbkejg) 点击「获取」。
- **手动加载（Edge / Chrome）**：
  1. 下载本仓库。
  2. 打开 `edge://extensions`（Chrome 为 `chrome://extensions`），开启「开发人员模式」。
  3. 点击「加载解压缩的扩展」，选择 `liubai` 文件夹。

## 使用

| 操作 | 方法 |
|---|---|
| 打开菜单 | 在空白处点击右键（添加链接 / 编辑布局 / 切换布局 / 设置） |
| 留白专注 | 双击空白处隐去搜索、链接与分组；再双击或按 `Esc` 恢复 |
| 调整布局 | 长按空白处，或右键 →「编辑布局」；拖动移动，拖控制点缩放，`Esc` 完成 |
| 添加链接与多开 | 右键 →「添加链接」，或直接从地址栏拖网址到空白处；点 `+ 多开网址` 或粘贴多行网址即可创建合集 |
| 管理链接 | 右键图标可编辑、删除、单开或复制全部网址；拖动排序，自动模式下拖到另一图标中心停顿可合并为合集 |
| 管理分组 | 双击重命名，拖动排序，右键可打开本组全部；方向键和滚轮切组，`Alt + 1~9` 速开前 9 个图标 |
| 搜索与计算 | 直接打字或按 `/` 聚焦。先匹配本地链接，支持自定义快捷前缀（如 `gh `、`yt `）与本地算式求值（回车复制） |
| 留白便笺 | 编辑布局 → 组件 → 开启「便笺」；支持上下左右 8 点自由调宽高，悬停右上角一键复制 |
| 外观与设置 | 右键 →「设置」，四枚页签统一管理外观壁纸、语言偏好、高清图标与备份数据 |

## 隐私

留白默认离线，不申请 `tabs`、`tabGroups` 等额外权限。以下功能仅在你主动开启或点击时联网：

| 功能 | 连接到 | 发送的内容 |
|---|---|---|
| 搜索 | 所选搜索引擎（默认调用浏览器自带搜索） | 仅发送搜索词；搜索历史默认关闭，开启后仅存本机最多 30 条，无痕不记录，不入备份 |
| 天气 | `api.open-meteo.com` | 精确到 0.1°（约 10 公里）的坐标，城市到坐标的换算在本地完成 |
| 必应壁纸 | `www.bing.com` | 无。请求不带账号信息 |
| 直接查找高清图标 | 明确授权的 HTTPS 网站及其声明的图标来源 | 按需请求公开页面和图标资源，不带 Cookie 或来源页面 |
| 通过 Icon Horse 查找 | `icon.horse` | 仅发送待查域名，服务也会收到请求 IP |

必需权限仅为 `storage`（保存设置）、`favicon`（读取浏览器本地图标缓存）和 `search`（调用默认搜索引擎）。收藏夹与网站权限均按需申请、用完即还。

## 致谢

天气数据来自 [Open-Meteo](https://open-meteo.com/)；时钟字体使用 SIL OFL 协议的 Inter Variable（见 `liubai/fonts/LICENSE.txt`）。

---

<a id="english"></a>

# Liubai New Tab

A minimal, local-first, private new tab extension for Microsoft Edge and Chrome.

[Install on Edge Add-ons](https://microsoftedge.microsoft.com/addons/detail/%E7%95%99%E7%99%BD%E6%A0%87%E7%AD%BE%E9%A1%B5/dnagbmdmkdbnogjjbmpmfonkhkdbkejg)

## Features

- **Free layout**: move, resize, show, or hide clock, date, search, weather, links, groups, and notes — with snapping, alignment guides, undo, and saved presets.
- **Multi-URL stacks**: group multiple URLs into one tile with an automatic 2×2 collage; left-click opens all in order, right-click opens any single page or copies all URLs.
- **Calm negative space**: double-click blank space to fade away distractions; supports day/night paired wallpapers, adaptive text contrast, and zero-flash startup.
- **Offline by default**: no account, no analytics, no background process, no extra permissions. Everything stays on your device.
- **Light & bilingual**: plain HTML / CSS / JavaScript with zero dependencies, zero build step, and native English & Simplified Chinese support.

## Install

- **Microsoft Edge Add-ons**: install directly from [Liubai New Tab on Edge Add-ons](https://microsoftedge.microsoft.com/addons/detail/%E7%95%99%E7%99%BD%E6%A0%87%E7%AD%BE%E9%A1%B5/dnagbmdmkdbnogjjbmpmfonkhkdbkejg).
- **Load unpacked (Edge / Chrome)**:
  1. Download this repository.
  2. Open `edge://extensions` (or `chrome://extensions`) and enable Developer mode.
  3. Click "Load unpacked" and select the `liubai` folder.

## Usage

| Action | How |
|---|---|
| Open menu | Right-click blank space (Add Link / Edit Layout / Switch Layout / Settings) |
| Focus Mode | Double-click blank space to fade search, links, and groups; double-click again or press `Esc` to restore |
| Edit layout | Long-press blank space or right-click → Edit Layout; drag to move, drag handles to resize, `Esc` to finish |
| Add links & stacks | Right-click → Add Link, or drag a URL from the address bar onto the page; click `+ Multi-URL` or paste multiple lines |
| Manage links | Right-click a tile to edit, delete, open one URL, or copy all; drag onto another tile center to merge into a stack |
| Manage groups | Double-click to rename, drag to reorder, right-click to open all; use arrow keys or scroll wheel to switch, `Alt + 1–9` to quick-launch |
| Search & math | Just type or press `/`. Matches your links first; supports customizable search shortcuts (e.g. `gh `, `yt `) and local math evaluation |
| Resizable notes | Edit Layout → Widgets → enable Note; resize freely from all 8 handles, hover top-right to copy |
| Settings & backup | Right-click → Settings to manage Appearance, Preferences, HD Icons, and JSON Data backups |

## Privacy

Liubai is offline by default and requests no `tabs` or `tabGroups` permissions. Network access starts only when enabled or triggered:

| Feature | Connects to | What is sent |
|---|---|---|
| Search | Selected engine (browser default unless changed) | Search query only; local history is off by default (max 30 items, excluded from incognito and backups) |
| Weather | `api.open-meteo.com` | Coordinates rounded to 0.1° (~10 km); city lookup runs locally |
| Bing wallpaper | `www.bing.com` | Nothing. Requests carry no account information |
| Direct HD icon lookup | Granted HTTPS sites and their declared icon hosts | Public page and icon requests without cookies or referrer |
| Icon Horse lookup | `icon.horse` | Queried hostname and request IP only |

Required permissions are `storage`, `favicon`, and `search`. Bookmarks and site permissions are requested on demand and revoked immediately after use.

## Credits

Weather data by [Open-Meteo](https://open-meteo.com/). Clock typography uses Inter Variable under the SIL OFL (`liubai/fonts/LICENSE.txt`).
