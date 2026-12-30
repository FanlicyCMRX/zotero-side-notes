# Zotero Side Notes v2.0.0

[![Zotero 中文社区 · 已收录](https://zotero-chinese.com/badges/listed.svg)](https://zotero-chinese.com/plugins/FanlicyCMRX/zotero-side-notes)

Zotero Side Notes 把笔记栏搬到 PDF 左侧，和论文、右侧 AI 同屏；不写公式、不写代码也能开箱即用，支持 **Zotero 7–11**。

> 已在 Windows 版 Zotero 11.0 上实测通过。使用原生笔记无需安装 Better Notes；若需使用 Better Notes 增强功能，请确认其版本支持当前 Zotero。

## 效果展示

![Zotero Side Notes 实机功能演示](./docs/assets/demo-workflow.gif)

| 侧边 AI 一键导入笔记（公式与排版完整保留） | 公式截图快速识别（可视化直改，告别手打） |
| :---: | :---: |
| ![侧边 AI 一键导入笔记](./docs/assets/feature-ai-to-note.png) | ![公式截图快速识别](./docs/assets/feature-formula-ocr.png) |
| **复制进 Word 自动转原生可编辑公式** | **多语言代码块整理（高亮与智能自动补全）** |
| ![复制进 Word 自动转原生公式](./docs/assets/feature-word-omml.png) | ![多语言高亮代码块与自动补全](./docs/assets/feature-code-autocomplete.png) |
| **Alt + 划选多段笔记，免复制直注 AI 对话框** | **多窗口双笔记分屏对照 + 双向/单向/原文链接** |
| ![Alt 选中笔记直注 AI 聊天框](./docs/assets/feature-note-to-ai.png) | ![多窗口双笔记分屏与互链](./docs/assets/feature-split-and-link.png) |

## v2.0.0 重大更新

- **Word 式可视化公式光标直改**：单击公式预览区任意位置即可放置闪烁竖线光标，支持直接输入、原子 `Backspace` / `Delete`、方向键与 `Shift` 扩选、`Tab` 跳空槽、`Ctrl+Z` / `Ctrl+Y` 撤销重做、双击选区（`↑ 扩选` / `⌫ 删除`）以及在光标处直接插入符号与结构模板，与下方 LaTeX 源码双向同步。
- **公式截图识别 (OCR) 与按需预热**：公式助手支持**框选截图、`Ctrl+V` 粘贴与拖入图片**识别 LaTeX，内置 **Ollama 本地 / Pix2Text 本地托管 / OpenAI 兼容（含智谱免费 GLM-4V）/ SimpleTex** 多方案。启动 Zotero 零加载，仅打开公式助手时按需预热（Pix2Text 闲置 5 分钟自动停止，Ollama `keep_alive: "5m"` 且 60 秒去重，云端 API 零预热请求）。
- **复制公式为 Word 原生公式 (OMML)**：复制含 LaTeX 公式的笔记段落时自动附带 Microsoft Word 原生可编辑 OMML 公式，粘贴进 Word 直接识别为内嵌公式。
- **Word 式插图环绕排版与 8 向缩放**：支持行内嵌入、左/右浮环绕、左/中/右独立成行与等比 8 向句柄缩放，修复环绕布局下点击图片焦点被邻近文字抢占的问题。
- **全新分标签页 Studio Paper 设置中心**：按功能分标签页组织设置，内置顶部「公式识别」独立标签页、分段式服务切换器与快捷预设，配置跨重启自动持久化。
- **科研语言高亮扩展**：内置 **TCAD（Sentaurus）** 与 **DFT（Quantum ESPRESSO / VASP）** 高亮与自动补全，继续支持自定义 JSON / TextMate `.tmLanguage.json` 语法文件。

## 解决的问题

在 Zotero 中精读论文时，右侧边栏往往同时承载笔记编辑器与 AI 对话插件（如 Awesome GPT），导致两者互斥、频繁切换；同时 AI 回答导入易丢公式格式、复杂公式手打低效、贴进 Word 变成不可编辑的图片，多篇笔记对照与回查原文也很繁琐。**Zotero Side Notes** 将原生笔记工作区独立至阅读器左侧，实现「左笔记 · 中论文 · 右 AI」三栏同屏协同，并打通 **AI 双向互传 → 公式截图识别 → Word 原生公式复制 → 多语言代码整理 → 多窗口分屏互链** 全链路。

## 核心特性

1. **① 侧边 AI 一键导入笔记（公式与排版完整保留）**：右栏 AI 回答可一键写入左侧伴读笔记，标题、缩进列表与数学公式格式不崩坏；与 PDF、AI 三栏同屏互不遮挡。
2. **② 公式截图快速识别 + 可视化直改**：`Σ` 公式助手支持框选截图、`Ctrl+V` 粘贴与拖图识别，提供实时预览（鼠标点哪改哪，不会写公式代码也能修改）与按需预热的免费本地/云端识别方案。
3. **③ 复制进 Word 自动转原生可编辑公式**：连同文字与公式 `Ctrl+C` 粘贴到 Microsoft Word，自动转为 Word 原生可编辑公式，无需重写 LaTeX。
4. **④ 多语言代码块整理 + 智能自动补全（`</>`）**：内置 Python / R / MATLAB 等 20+ 种常用语言（另含 Sentaurus TCAD、QE/VASP 等理工科研语法，可按需导入自定义语法文件），带语法高亮、行号、智能补全与双击回编。
5. **⑤ `Alt` + 划选多段笔记，免复制直注 AI 聊天框**：左侧笔记划词自动同步至右侧 Awesome GPT 引用卡片，按住 `Alt` 支持多段累加打包追问。
6. **⑥ 多窗口双笔记分屏 + 双向/单向/原文链接**：按住顶栏拖出置顶悬浮窗（拖回左侧自动磁吸），支持上下/左右双笔记分屏对照；划词浮现操作胶囊，一键建立双向链接、单向链接或回链当前 PDF 页码与选中原文段落。
7. **加餐 · Word 级插图排版 + PPT 级无损标注**：单击图片切换行内/环绕/居中排版并 8 向缩放；双击进入浮窗画板，支持 15 种形状、文本框、内嵌公式与对齐参考线（无损保存，随时二次编辑）。
8. **安全可逆、零依赖卸载**：直接复用 Zotero 原生笔记（无需 Better Notes，亦深度兼容），不动 Zotero 本体和你的文献库；禁用或卸载时自动保存笔记并清理干净界面与后台设置。

## 安装与升级

### 方式一：Zotero 中文插件社区安装（推荐）

本插件已被 [Zotero 中文社区插件商店](https://zotero-chinese.com/plugins/FanlicyCMRX/zotero-side-notes) 收录，可通过社区插件市场直接搜索 **「伴读笔记」 / Side Notes** 安装与自动同步更新。

> 新版本发布到 GitHub Release 后，中文社区商店通常会在每日定时任务中自动同步（北京时间每日 06:25 左右）。

### 方式二：手动安装 `.xpi`

1. 前往 [GitHub Releases](https://github.com/FanlicyCMRX/zotero-side-notes/releases) 下载最新版本的 `zotero-side-notes.xpi`。
2. 打开 Zotero → 菜单栏 **工具 (Tools) → 插件 (Plugins)**。
3. 点击右上角齿轮图标 → **Install Plugin From File...** → 选择 `zotero-side-notes.xpi`。
4. 打开任意 PDF 论文即可自动展开左侧伴读笔记栏；未安装 Ethereal Style 时，可点击 PDF 工具栏左上角伴读按钮或左边缘展开把手切换显示。

### 从旧版升级

已安装旧版（含 `v0.6.x` / `v1.0.0` / `v1.1.0`）的用户直接在 Zotero 插件管理器中点击 **「检查更新」** 即可无缝升级至 `v2.0.0`，无需卸载，笔记与绑定关系不会丢失。

---

## 快速配置教程

打开 Zotero → **设置 (Settings) → Side Notes**，即可按标签页完成各项配置：

### 1. 公式截图识别 (OCR) 配置

支持三种主流方式，**启动 Zotero 均不自动加载模型**，仅在打开公式助手时按需预热：

- **本地 Ollama（免费离线，独显推荐）**：安装 Ollama → 执行 `ollama pull qwen2.5vl:7b` → 在 **公式识别** 页选 `OpenAI 兼容` → 点快捷预设 **`Ollama 本地`** → API Key 留空 → 点击 **「测试连接」**。
- **本地 Pix2Text（免费轻量，CPU 友好）**：在 **公式识别** 页选 **`Pix2Text`** → 点击 **「复制安装命令」** 在 PowerShell 执行创建 venv（锁定 `"rapidocr>=3.9.1,<3.10"`）→ 点 **「自动探测」** → 开启 **「自动启动本地服务」** → 点击 **「测试连接」**。
- **云端 API（零部署）**：选 `OpenAI 兼容`（可一键填入 **`智谱免费 GLM-4V`** 或 **`OpenAI`**）或 **`SimpleTex`**，填入 API Key / Token 后测试连接。

> **📖 完整图文级步骤（含 D 盘存放 Ollama 模型、国内镜像加速、Conda/venv 两种安装法与常见问题排查）：[公式截图识别 (OCR) 完整配置教程](./docs/formula-ocr-setup.md)**

### 2. 复制公式为 Word 原生公式

在 **设置 → Side Notes → 写作与联动** 中开启 **「复制含公式内容时自动兼容 Microsoft Word」**（默认开启）。之后在笔记中选中包含 LaTeX 公式的文字并 `Ctrl+C`，直接粘贴到 Microsoft Word 即可得到可编辑的原生公式对象。

### 3. 自定义代码高亮语法文件

在 **设置 → Side Notes → 代码与语法** 中可选择默认高亮语言、开启智能补全，并点击 **「导入语法文件…」** 导入声明式 JSON 或 VS Code TextMate `.tmLanguage.json` 语法定义，保存后在所有窗口即时生效。

---

## 快捷键

| 快捷键 | 功能 |
|---|---|
| `Alt + Shift + N` | 展开 / 折叠左侧伴读笔记栏 |
| `Alt + M` / `Ctrl + Shift + M` | 呼出原生公式框 / 配合顶栏 `Σ` 浮动公式助手可视化编辑与 OCR 识别 |
| `Alt + S` / `Ctrl + V` | 在公式助手中框选截图或粘贴图片识别公式 (OCR) |
| `Alt + K` / `Ctrl + Shift + K` | 呼出 `</>` Typora 风格高亮代码块助手 |
| `Ctrl + Shift + I` | 将右侧栏当前选中的文本一键写入左侧笔记 |
| `Ctrl + Enter` | 在公式助手 / 代码块助手中确认插入 |

## 本地开发与构建

```powershell
npm install
npm run typecheck
npm test
npm run build
```

构建产物生成于 `release/zotero-side-notes.xpi`。

## License

本项目采用 [MIT License](./LICENSE) 开源。
