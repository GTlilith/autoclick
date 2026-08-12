# AGENTS.md

## 项目概览
AutoClick 助手 —— 一款 Edge 浏览器扩展，支持页面框选定位目标元素，定时自动点击目标按钮，并提供毛玻璃悬浮窗进行状态监控与控制。

## 技术栈
- 纯前端浏览器扩展（Manifest V3）
- 无构建步骤，纯静态文件
- Content Script 注入模式（content.js + content.css）
- 使用 chrome.storage.local 持久化方案数据
- Landing Page 使用原生 HTML/CSS/JS，直接下载预生成的扩展 ZIP 包

## 目录结构
```
C:\Users\glitt\gtlish\autoclick\
├── index.html                  # 安装说明与下载页面
├── styles/main.css             # Landing page 基础样式
├── extension/
│   ├── manifest.json           # 扩展清单（Manifest V3），按需启用权限
│   ├── background.js           # 工具栏启用、脚本注入及页面刷新后恢复
│   ├── content.js              # 面板 UI、iframe 框选、方案管理及自动点击逻辑
│   ├── content.css             # 昼夜主题、悬浮面板及框选高亮样式
│   └── icons/
│       ├── icon16.png          # 16x16 扩展图标
│       ├── icon48.png          # 48x48 扩展图标
│       └── icon128.png         # 128x128 扩展图标
├── autoclick-extension.zip     # 安装页直接下载的预生成扩展包
├── server.js                   # 本地静态服务器
├── DESIGN.md                   # 设计规范
└── AGENTS.md                   # 本文件
```

## 构建与运行
- 无需构建，静态文件直接通过 HTTP 服务器托管
- 开发服务器：`node server.js`（默认端口 5000，可用 `DEPLOY_RUN_PORT` 指定）
- 扩展本身无需服务器，通过 Edge `edge://extensions` 加载解压缩的 `extension/` 文件夹

## 扩展功能逻辑
1. **按需启用**：用户点击工具栏图标后，仅向当前标签页注入扩展；浏览器保护页面不尝试注入
2. **页面框选拾取**：支持顶层文档及可访问的多层同源 iframe，鼠标移动时实时高亮元素；点击确认，按 ESC 取消
3. **方案管理**：保存 iframe 路径、CSS 路径和展示信息，支持切换与删除；旧版无 iframe 路径的方案仍兼容
4. **悬浮面板**：支持拖拽、固定、折叠、关闭，以及蓝白浅色和深色主题切换
5. **自动点击**：支持固定或随机间隔，并可在页面整体刷新后恢复运行状态和倒计时
6. **状态统计**：显示倒计时、点击次数和累计运行时长
7. **状态持久化**：使用 `chrome.storage.local` 保存方案、主题及运行恢复数据

## 修改指南
- 修改框选拾取逻辑：编辑 `content.js` 中 `enterPickMode()` / `onPickMouseMove()` / `onPickClick()` 函数
- 修改 CSS 路径生成策略：编辑 `content.js` 中 `getCssPath()` 函数
- 修改默认间隔：编辑 `content.js` 中 `DEFAULT_INTERVAL_MIN` 常量
- 修改框选高亮样式：编辑 `content.css` 中 `.ac-pick-hover` / `.ac-pick-hint-bar` 相关样式
- 修改视觉风格：编辑 `content.css`，参考 DESIGN.md 中的配色方案
