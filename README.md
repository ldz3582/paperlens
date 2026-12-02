# PaperLens · 英文文献阅读器

一个**本地优先、免费、可自建**的英文文献阅读器：划词翻译、全文对照、AI 精读、高亮笔记、生词本、文献库，全部在自己的电脑上完成。

> 对标小绿鲸（xljsci）的英文阅读体验，但不需要订阅、不上传 PDF、不限制设备，并且可以接入自己的 AI Key 获得比会员更好的翻译和精读效果。

![首页](docs/home.png)

## 为什么自己做

| | 小绿鲸 | PaperLens |
| --- | --- | --- |
| 价格 | 会员订阅 | 免费（AI 用多少花多少） |
| 文献上传 | 云端 | 只在本机 IndexedDB |
| 翻译引擎 | 平台内置 | Chrome 离线 / MyMemory / DeepSeek / DeepL / LibreTranslate 自由切换 |
| 术语控制 | 平台词库 | 自建术语表 + AI 学术翻译 |
| 全文翻译 | 保留排版 | 段落对照 + 译文覆盖原文 |
| 数据导出 | 受限 | 笔记 / 双语 / 原文 / 生词一键 Markdown |
| 二次开发 | 不可 | 全部源码，local-first |

## 功能

- **PDF 阅读**：连续滚动、虚拟渲染、目录书签、缩放、页码跳转、阅读进度记忆
- **段落级对照翻译**：自动识别单/双栏排版，按段翻译；点击段落可在 PDF 中定位
- **沉浸式覆盖翻译**：把中文译文直接盖在英文段落上，字号自动适配
- **划词翻译**：选中即译，支持 4 色高亮、笔记、生词、朗读、AI 精读
- **词典**：有道词典中文释义 + 音标 + 发音，英文释义兜底
- **AI 精读**：全文速读、段落拆解、术语表、论文问答（流式输出，兼容 DeepSeek / OpenAI 接口）
- **笔记系统**：高亮批注、按页浏览、编辑删除、Markdown 导出
- **生词本**：单词、音标、释义、原文语境，支持导出
- **全文搜索**：跨页检索，结果定位到段落
- **文献库**：拖拽导入、标签、重命名、删除、阅读进度
- **主题**：浅色 / 深色 / 跟随系统

![阅读器](docs/reader.png)

### 划词翻译与词典

选中即译；单词自动查有道词典，带音标和发音；一句话也能直接得到整句翻译。

![划词](docs/selection.png)

### 沉浸式覆盖翻译

把译文直接盖在原文段落上，字号自动适配，适合快速泛读。

![覆盖翻译](docs/overlay.png)

### AI 精读

全文速读、段落拆解、术语表、追问，流式输出 Markdown。

![AI 精读](docs/ai.png)

### 深色模式

![深色](docs/dark.png)

## 快速开始

环境要求：macOS / Windows / Linux，**Node.js 18+**，推荐 **Chrome 138+**（用到浏览器内置离线翻译）。

### macOS

双击 `启动 PaperLens.command`，会打开一个无地址栏的 Chrome 应用窗口，地址是 `http://127.0.0.1:4173/`。

### 命令行

```bash
cd app
node server.mjs --open
```

运行时零 npm 依赖（PDF.js 已本地化在 `app/vendor/`）。

打开 <http://127.0.0.1:4173/>，把 PDF 拖进窗口即可。

> 不要直接双击 `index.html`：PDF.js worker 和本地代理需要 HTTP 服务。
>
> 更新代码后如果界面没变化，按 `Cmd/Ctrl + Shift + R` 强制刷新（设置页右下角会显示版本号）。

## 使用说明

1. **导入**：拖入 PDF 或点「导入 PDF」。文件保存在浏览器 IndexedDB，不上传。
2. **翻译本页**：右上角「翻译本页」，译文出现在右侧「对照翻译」。首次使用 Chrome 翻译需要下载一次语言包（约 100MB，之后完全离线）。
3. **整篇翻译**：右侧「翻译整篇」，按页推进，可随时停止。译文会缓存，重开文献直接显示。
4. **划词**：在 PDF 中选中英文，弹出卡片：
   - 单词：中文释义 + 音标 + 发音
   - 句子：整句翻译
   - 可高亮（4 色）、写笔记、加入生词本、让 AI 精读
5. **覆盖模式**：点右上角高亮图标，中文译文直接覆盖原文，适合快速泛读。
6. **AI**：设置里填入 DeepSeek/OpenAI 兼容接口的 Base URL、Key、模型名。然后使用「全文速读 / 精读本页 / 术语表 / 提问」。
7. **搜索**：左侧「搜索」或 `Cmd/Ctrl + F`，回车检索全文。
8. **导出**：右上角下载图标，可导出笔记、双语对照、原文、AI 对话。

### 快捷键

| 快捷键 | 作用 |
| --- | --- |
| `←` / `→` | 上一页 / 下一页 |
| `Cmd/Ctrl + F` | 全文搜索 |
| `Esc` | 关闭弹窗 / 取消划词卡片 |

## 翻译引擎怎么选

| 引擎 | 费用 | 质量 | 说明 |
| --- | --- | --- | --- |
| **自动（默认）** | 免费 | 依次降级 | AI → MyMemory → Chrome，失败自动切换 |
| AI 学术翻译 | 极低（约几分钱/篇） | 最好 | DeepSeek 等，支持术语表统一译名 |
| Chrome 内置 | 免费 | 一般 | 完全离线，专业术语容易直译（Transformer→变压器） |
| MyMemory | 免费 | 较好 | 无需 Key，匿名约 5000 字符/天，填邮箱可提升到 50000 |
| Google 翻译 | 免费 | 好 | 需要能访问 `translate.googleapis.com` |
| DeepL | 有免费额度 | 很好 | 需要 API Key |
| LibreTranslate | 自建免费 | 一般 | 可填自建实例地址 |

**推荐配置**：DeepSeek API Key（[platform.deepseek.com](https://platform.deepseek.com)）。一篇论文全文翻译通常只花几分钱，质量和小绿鲸的「AI 翻译」同级甚至更好，还能用自定义术语表。


## 用 Command Code 订阅跑 AI（可选）

如果你已经有 Command Code 会员，不用再单独买 DeepSeek Key——它提供 OpenAI 兼容的 Provider API，可以直接接进来：

1. 登录 [commandcode.ai/studio](https://commandcode.ai/studio) → **API Keys** → 生成 Key（和 CLI 共用）
2. 本应用「设置 → AI」→ 服务商预设选 **Command Code (Provider API)**
3. 粘贴 Key，点 **读取模型**，在下拉里选择 `deepseek/deepseek-v4.1-flash`（推荐，中文好、快、便宜）

> 模型字段必须填 API 的模型 ID，**不是界面展示名**。`deepseekV4.1` 会报 `unsupported_model`，正确写法是 `deepseek/deepseek-v4.1-flash`。新版会自动纠正常见错名，并支持下拉选择。
4. 点 **测试连接**，成功后所有划词翻译、全文翻译、AI 精读都会走你的订阅

额度规则（以官网为准）：

- **GOAT / Pro / Max**：套餐额度可以直接抵扣 Provider API 调用
- **Go**：Go 套餐额度不支付 API，API 请求走 credits（按上游原价，无加价）
- 免费模型：`recursive/flint-v1.0:free`、`stealth/glyph-cluster:free` 每天各 1000 次（预览期）

Base URL 固定为 `https://api.commandcode.ai/provider/v1`，支持看 `/models` 返回的 100+ 模型（Kimi、GLM、Qwen、Claude、GPT、Gemini 等）。

![AI 设置](docs/settings-ai.png)

## 数据与隐私

- PDF、笔记、生词、翻译缓存全部存在浏览器 IndexedDB（`paperlens` 库）。
- 设置存在 `localStorage`。
- 翻译请求只发给你选择的翻译服务；AI 请求只发给你填写的 API 地址。
- 本地 Node 服务只监听 `127.0.0.1`，仅用于静态文件和跨域代理。
- 数据按页面地址隔离（`http://127.0.0.1:4173`）。请固定用这个地址打开；换端口或换浏览器会看到空的文献库。
- 清理浏览器数据会丢失文献，请定期导出笔记。

## 技术架构

```
app/
├── index.html          单页应用
├── css/app.css         设计系统 / 阅读器 / 弹窗
├── js/
│   ├── app.js          主逻辑：文献库、阅读器、划词、笔记、AI、设置
│   ├── viewer.js       PDF 渲染：虚拟滚动、文本层、高亮、译文覆盖
│   ├── pdftext.js      版面分析：组行、切栏、段落合并
│   ├── translate.js    翻译引擎链、缓存、词典
│   ├── ai.js           OpenAI 兼容客户端（SSE 流式）
│   ├── net.js          本地代理 / 直连
│   ├── store.js        IndexedDB 数据层
│   └── util.js         工具、Markdown 渲染、Toast
├── server.mjs          零依赖静态服务 + /api/proxy
└── vendor/pdfjs/       PDF.js 4.10.38（本地化，无需 CDN）
```

关键实现：

- **PDF 渲染**：PDF.js 按 scale=1 取 viewport，按 DPR 绘制 canvas；只渲染视口附近页面，远处页面释放显存。
- **文本层**：用 canvas `measureText` 反算 `scaleX`，把透明文字精确覆盖到 PDF 文字上，保证选中区域与视觉一致。
- **段落还原**：按基线组行 → 行内大空隙切分栏位 → 用「左右两侧长文本」证据判断双栏 → 通栏行作分隔带、带内先左后右 → 依据行距/缩进/字号合并段落。支持连字符断词、上下标、页眉页脚、图内小字过滤。
- **翻译缓存**：`provider + 目标语言 + 文本 hash` 作为 key，IndexedDB 存储，重开文档零请求恢复。
- **AI 流式**：本地代理透传 SSE，前端逐块渲染 Markdown。

## 开发与测试

```bash
cd app
npm install                # 仅测试需要（puppeteer-core）
node server.mjs            # 开发服务

# 另开终端，下载测试论文后运行端到端测试
bash test/fetch-assets.sh
node test/e2e.mjs          # 需要本机 Chrome
```

> 运行时不需要任何 npm 依赖：PDF.js 已本地化在 `app/vendor/`，服务端只用 Node 内置模块。

测试覆盖：导入 PDF、渲染、翻译、划词弹窗、词典、高亮持久化、覆盖模式、全文搜索、设置、刷新恢复。AI 流式输出已用本地 mock 服务人工验证。

## 已知限制

- 扫描版 PDF 没有文本层，无法翻译/搜索（后续可接 OCR）。
- 复杂版式（多栏+图表混排、公式）段落可能被切碎，可用右侧译文对照兜底。
- Chrome 内置翻译质量依赖浏览器模型，专业术语建议用 AI 翻译。
- 翻译缓存不会自动清理，可在「设置 → 数据」里清空。

## 后续可以加

- OCR（扫描版）与公式识别
- 云同步 / WebDAV
- 文献元数据（DOI/arXiv 自动抓取）与 BibTeX 导出
- 笔记模板（研究背景/方法/结果/局限）
- 桌面打包（Tauri / Electron）与全局快捷键
- 多标签页阅读、PDF 拆分视图

## 打包成桌面 App

代码本身就是纯前端 + 一个 30 行的 Node 代理，推荐用 [Tauri](https://tauri.app) 包壳：把 `app/` 作为静态资源，代理改成 Tauri 的 HTTP 插件或本地 sidecar 即可，体积可控制在 10MB 以内。

---

如果这个工具帮你省下了会员费，欢迎把它改成更适合自己课题的版本。
