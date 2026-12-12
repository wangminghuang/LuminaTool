# LuminaTool

把 Markdown 变成打印级 PDF 的轻量工具。浏览器里实时调参、所见即所得预览，一键导出；同一套渲染与分页逻辑又封装成 Node 命令行，无界面也能批量出 PDF，两端的输出保持一致。

解决的问题很具体：常见的 `html2canvas + jsPDF` 方案会把整篇文档先画到一张超高的 canvas 上，文档一长（几十页）canvas 高度就突破浏览器单边限制，导出的 PDF 页数正常却整页空白。LuminaTool 改成**逐页光栅化**：先克隆容器拿到真实打印宽度与总高度，再按页裁切、逐页绘制、逐页写入 PDF，长文档不会再触发画布上限。

## 功能特性

**编辑与预览**

- 左侧 Markdown 编辑、右侧实时预览，双栏滚动按比例联动同步
- 窄屏切换为“编辑 / 预览”两个标签页，不再左右挤压
- 支持 GFM（表格、任务列表、删除线）与软换行
- 代码块按语言高亮（highlight.js），未知语言回退为纯文本
- 数学公式基于 KaTeX：`$...$`、`$$...$$`、`\[...\]`、`\(...\)` 均可识别，转换时自动跳过代码块与行内代码
- 明暗两套主题，随设置即时切换

**排版参数（全部可视化调节，带滑杆与数字输入框）**

| 参数 | 范围 / 选项 | 说明 |
| --- | --- | --- |
| 字体大小 | 10 至 24 px | 正文字号 |
| 行距 | 数值滑杆 | 影响整篇行高 |
| 标题间距 | em | 标题上下留白 |
| 上下边距 | 0 至 50 mm | 页眉页脚区域留白 |
| 左右边距 | 0 至 50 mm | 影响换行与页数 |
| 字体栈 | 系统默认 / 衬线体 / 等宽体 | `-apple-system`、`Georgia`、`SF Mono` 三套 |
| 纸张 | A4 / A3 / Letter / Legal | 对应 21×29.7、29.7×42、21.59×27.94、21.59×35.56 cm |
| 无空行模式 | 开 / 关 | 压缩连续空行，去掉行首空白，适合段落密集的稿子 |
| 无横切线模式 | 开 / 关 | 渲染前移除 `---`、`***`、`___` 分隔线 |
| 主题 | 亮 / 暗 | 仅影响预览与导出底色 |

**导出**

- 导出为位图 PDF，`scale = 2`，A4 下每页 canvas 约 1406 × 2063 px
- 等待 `document.fonts.ready` 后再截图，避免字体未加载导致换行错位
- 超宽行间公式（`.katex-display`）在导出前临时缩放，导出结束恢复原样
- 保留 `html2pdf.js` 的打印宽度克隆与 `break-inside: avoid` 避分页规则
- 逐页把 canvas 写成 JPEG 并加入 `jsPDF`，写入后立即把 canvas 宽高置 0，避免多页位图同时占内存
- 文本链接按页映射成 PDF 链接区域
- 每次导出同时生成诊断 TXT（容器尺寸、打印区尺寸、页数、公式与避分页元素数量、透明像素比例等），不含正文，可点“下载诊断 TXT”取回

**命令行**

- `scripts/md2pdf.mjs` 在无头 Chromium 里复用与网页完全相同的渲染和分页逻辑
- 参数与网页设置一一对应，支持 `--settings` 传入整份 JSON 覆盖
- 可用 `--font-file` 注册本地字体（woff2 / woff / ttf / otf），解决服务器缺字体导致的排版漂移
- 自动按“项目内置 Chromium → 系统 Chrome → 系统 Edge”顺序探测浏览器，也可用 `--browser` 指定可执行文件
- 输出完成时打印页数、文件大小与耗时，可选写出诊断文件

## 技术栈

| 层 | 选型 |
| --- | --- |
| 框架 | React 19.2 + React Router 7.15（`ssr: false`，SPA 模式） |
| 构建 | Vite 8 + TypeScript 5.9 |
| 样式 | 原生 CSS（`app/app.css`，约 585 行） |
| Markdown | marked 18 + marked-katex-extension 5.1 |
| 公式 | KaTeX 0.19 |
| 代码高亮 | highlight.js 11.11 |
| 导出 | html2canvas 1.4.1 + html2pdf.js 0.14 + jsPDF 4.2.1 |
| 命令行 | Node 20+ + playwright-core 1.65（无头 Chromium） |
| 包管理 | pnpm |
| 代码质量 | ESLint 10 + Prettier 3 |

## 目录结构

```text
LuminaTool/
├── app/
│   ├── routes/home.tsx                # 唯一的页面：编辑器、预览、设置面板、导出入口（546 行）
│   ├── lib/
│   │   ├── pdf-export-core/
│   │   │   ├── index.ts               # 导出核心：逐页光栅化、分页、链接、诊断（495 行）
│   │   │   └── README.md              # 核心模块的可复用说明与调用示例
│   │   └── utils.ts
│   ├── components/ui/button.tsx       # shadcn 风格按钮
│   ├── types/html2pdf.d.ts            # html2pdf.js 的类型声明
│   ├── app.css                        # 全部样式与明暗主题变量
│   ├── root.tsx                       # HTML 骨架、字体预连接、错误边界
│   └── routes.ts                      # 只有一个 index 路由
├── scripts/md2pdf.mjs                 # 命令行导出（651 行）
├── docs/pdf-export-diagnosis-and-reuse.md   # 长文空白 PDF 的排查记录与复用方法
├── Dockerfile                         # 前端镜像（多阶段构建）
├── package.json / pnpm-lock.yaml / pnpm-workspace.yaml
├── vite.config.ts / react-router.config.ts / tsconfig.json
└── components.json                    # shadcn 配置
```

## 快速开始

环境要求：Node.js 20 及以上、pnpm 9 及以上。

```bash
pnpm install
pnpm dev
```

打开 `http://localhost:5173`，左侧输入 Markdown，右侧预览，顶部“设置”展开排版面板，“导出 PDF”下载文件。

生产构建：

```bash
pnpm build
pnpm start
```

其他脚本：

```bash
pnpm typecheck    # 类型检查
pnpm lint         # ESLint
pnpm format       # Prettier 格式化
```

## 命令行导出

```bash
# 最简用法，输出与输入同名的 PDF
pnpm md2pdf 说明.md

# 指定输出与排版参数
node scripts/md2pdf.mjs 说明.md -o 说明.pdf \
  --font-size 14 --line-height 1.1 \
  --margin-v 12 --margin-h 12 \
  --page-size a4 --theme light \
  --scale 2 --diagnostics 诊断.txt
```

常用参数：

| 参数 | 默认值 | 说明 |
| --- | --- | --- |
| `-o, --output` | 与输入同名 `.pdf` | 输出路径 |
| `--settings` | 无 | 整份设置的 JSON 字符串或 JSON 文件路径，优先级高于单项参数 |
| `--font-size` | 14 | 字号（px） |
| `--line-height` | 1.1 | 行距 |
| `--heading-spacing` | 0.5 | 标题间距（em） |
| `--margin-v` / `--margin-h` | 12 / 12 | 上下 / 左右边距（mm） |
| `--font-family` | `-apple-system, ...` | CSS 字体栈 |
| `--font-file` | 无 | 注册本地字体并优先使用（woff2/woff/ttf/otf） |
| `--page-size` | `a4` | `a4`、`a3`、`letter`、`legal` |
| `--theme` | `light` | `light` 或 `dark` |
| `--compact` | 关闭 | 无空行模式 |
| `--no-hr` | 关闭 | 无横切线模式 |
| `--scale` | 2 | 光栅化倍率，越大越清晰、内存越高 |
| `--browser` | 自动探测 | 指定 Chromium / Chrome 可执行文件 |
| `--diagnostics` | 无 | 诊断信息写出的 txt 路径 |

浏览器内核：脚本优先使用项目内 `.browsers/` 目录的 Chromium，其次系统 Chrome、系统 Edge。本机什么都没装时执行一次：

```bash
PLAYWRIGHT_BROWSERS_PATH=.browsers npx playwright-core install chromium
```

注意 `--font-file` 在跨平台场景很关键：默认字体栈依赖系统字体，Windows、macOS 与 Linux 服务器渲染同一份 Markdown 时行宽和分页会有差异，固定字体后两端才能对齐。

## 导出核心的复用

`app/lib/pdf-export-core/` 可以整目录搬到其他 TypeScript 前端项目，自身说明见该目录下的 README。要点：

```bash
pnpm add html2canvas@1.4.1 html2pdf.js@0.14.0 jspdf@4.2.1
```

`html2canvas` 与 `jspdf` 必须声明为**直接依赖**，因为应用代码会直接 import，而 pnpm 不保证能访问 `html2pdf.js` 的传递依赖。

```ts
import { exportHtmlElementToPdf } from './pdf-export-core'

const result = await exportHtmlElementToPdf({
  element: previewElement,
  settings: {
    fontSize: 14, lineHeight: 1.5, headingSpacing: 0.5,
    marginVertical: 12, marginHorizontal: 12,
    fontFamily: 'sans-serif', pageSize: 'a4',
    theme: 'light', compactMode: false, noHorizontalLine: false,
  },
  markdown: sourceMarkdown,
  renderedHtmlLength: renderedHtml.length,
  scale: 2,
  filename: 'export.pdf',
})
```

调用方负责把 Markdown 渲染成已挂载、样式确定的 DOM，核心只做克隆、分页、截图与落盘（PDF 生成）。

## 已知问题

- **导出的 PDF 是位图**：文字不可选、不可搜索，放大有栅格感。若要可选文字，需要换 Chromium 原生打印（`page.pdf()`），但分页与公式缩放会与现有预览不一致。
- **Dockerfile 与包管理器不匹配**：仓库用 pnpm（`pnpm-lock.yaml`），Dockerfile 仍是 `npm ci` + `package-lock.json`，直接构建会失败，应改为 `corepack enable && pnpm install --frozen-lockfile`。
- **仓库混入本地文件**：`.idea/`（IDE 配置）与 `.uploads/`（一条需求记录 txt）已进版本库，`.gitignore` 里虽有 `.idea/`，但文件已被跟踪。
- **HTML 注入面**：预览用 `dangerouslySetInnerHTML` 渲染 marked 输出，未做 sanitize，粘贴来源不可信的 Markdown 时存在 XSS 风险。
- **无自动化测试与 CI**，`vite`、`playwright-core` 等依赖版本偏新，升级需回归验证导出。

## 相关文档

`docs/pdf-export-diagnosis-and-reuse.md` 记录了“几十页 PDF 全空白”的完整排查过程：数据集、像素采样为什么曾把透明区误判成内容、预览高度为何不能用于估算页数、避分页留白块如何影响高度，以及逐页渲染的修复思路与跨项目复用步骤。

## 开源协议

本项目基于 [MIT License](LICENSE) 开源，Copyright (c) 2026 Minghuang Wang。

你可以自由使用、修改、分发本项目代码，包括商业用途，但需保留版权声明与许可声明；软件按“原样”提供，不附带任何明示或暗示的担保。
