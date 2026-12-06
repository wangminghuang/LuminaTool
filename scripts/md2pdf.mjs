#!/usr/bin/env node
/**
 * Markdown → PDF（与浏览器端导出的渲染/分页逻辑保持同一套）
 *
 * 用法:
 *   node scripts/md2pdf.mjs input.md -o output.pdf [options]
 *
 * 常用参数:
 *   --settings <json|file>   完整设置（JSON 字符串或 JSON 文件路径）
 *   --font-size <px>         字体大小，默认 14
 *   --line-height <n>        行距，默认 1.1
 *   --heading-spacing <em>   标题间距，默认 0.5
 *   --margin-v <mm>          上下边距，默认 12
 *   --margin-h <mm>          左右边距，默认 12
 *   --font-family <css>      字体栈
 *   --font-file <path>       注册本地字体文件（woff2/woff/ttf/otf）并优先使用
 *   --page-size <a4|a3|letter|legal>  纸张，默认 a4
 *   --theme <light|dark>     主题，默认 light
 *   --compact                无空行模式
 *   --no-hr                  无横切线模式
 *   --scale <n>              光栅化倍率，默认 2
 *   --browser <path>         指定 Chromium/Chrome 可执行文件
 *   --diagnostics <path>     把诊断信息写到指定 txt
 *   -h, --help               查看帮助
 */
import { readFile, writeFile, mkdtemp, rm } from 'node:fs/promises'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { pathToFileURL, fileURLToPath } from 'node:url'
import { marked } from 'marked'
import markedKatex from 'marked-katex-extension'
import hljs from 'highlight.js'

const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
// 浏览器内核固定在项目目录，避免重复下载；也可用环境变量覆盖。
process.env.PLAYWRIGHT_BROWSERS_PATH ||= path.join(PROJECT_ROOT, '.browsers')

const DEFAULT_FONT_FAMILY = "-apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif"

const DEFAULT_SETTINGS = {
  fontSize: 14,
  lineHeight: 1.1,
  headingSpacing: 0.5,
  marginVertical: 12,
  marginHorizontal: 12,
  fontFamily: DEFAULT_FONT_FAMILY,
  pageSize: 'a4',
  theme: 'light',
  compactMode: false,
  noHorizontalLine: false,
}

const PAGE_DIMENSIONS_CM = {
  a4: { width: 21, height: 29.7 },
  a3: { width: 29.7, height: 42 },
  letter: { width: 21.59, height: 27.94 },
  legal: { width: 21.59, height: 35.56 },
}

function printHelp() {
  const header = readFileSync(fileURLToPath(import.meta.url), 'utf8')
    .split('\n')
    .slice(1, 24)
    .map((line) => line.replace(/^\s*\* ?/, '').replace(/^\/\*\*?$/, ''))
    .join('\n')
  console.log(header)
}

function fail(message) {
  console.error(`[md2pdf] ${message}`)
  process.exit(1)
}

function toNumber(value, name) {
  const parsed = Number(value)
  if (!Number.isFinite(parsed)) fail(`${name} 需要是数字，收到: ${value}`)
  return parsed
}

async function loadSettings(raw) {
  const trimmed = raw.trim()
  if (trimmed.startsWith('{')) return JSON.parse(trimmed)
  const filePath = path.resolve(trimmed)
  if (!existsSync(filePath)) fail(`设置文件不存在: ${filePath}`)
  return JSON.parse(await readFile(filePath, 'utf8'))
}

async function parseArgs(argv) {
  const options = {
    input: null,
    output: null,
    settings: { ...DEFAULT_SETTINGS },
    scale: 2,
    browser: null,
    fontFile: null,
    diagnostics: null,
  }

  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index]
    const next = () => {
      if (index + 1 >= argv.length) fail(`参数 ${arg} 缺少值`)
      return argv[++index]
    }

    switch (arg) {
      case '-h':
      case '--help':
        printHelp()
        process.exit(0)
        break
      case '-o':
      case '--output':
        options.output = next()
        break
      case '--settings': {
        const override = await loadSettings(next())
        options.settings = { ...options.settings, ...override }
        break
      }
      case '--font-size':
        options.settings.fontSize = toNumber(next(), '--font-size')
        break
      case '--line-height':
        options.settings.lineHeight = toNumber(next(), '--line-height')
        break
      case '--heading-spacing':
        options.settings.headingSpacing = toNumber(next(), '--heading-spacing')
        break
      case '--margin-v':
        options.settings.marginVertical = toNumber(next(), '--margin-v')
        break
      case '--margin-h':
        options.settings.marginHorizontal = toNumber(next(), '--margin-h')
        break
      case '--font-family':
        options.settings.fontFamily = next()
        break
      case '--font-file':
        options.fontFile = path.resolve(next())
        break
      case '--page-size':
        options.settings.pageSize = next().toLowerCase()
        break
      case '--theme':
        options.settings.theme = next() === 'dark' ? 'dark' : 'light'
        break
      case '--compact':
        options.settings.compactMode = true
        break
      case '--no-hr':
        options.settings.noHorizontalLine = true
        break
      case '--scale':
        options.scale = toNumber(next(), '--scale')
        break
      case '--browser':
        options.browser = path.resolve(next())
        break
      case '--diagnostics':
        options.diagnostics = path.resolve(next())
        break
      default:
        if (arg.startsWith('-')) fail(`未知参数: ${arg}（用 --help 查看用法）`)
        if (options.input) fail(`只能指定一个输入文件，收到: ${arg}`)
        options.input = arg
    }
  }

  if (!options.input) fail('缺少输入 Markdown 文件')
  if (!PAGE_DIMENSIONS_CM[options.settings.pageSize]) {
    fail(`不支持的纸张: ${options.settings.pageSize}`)
  }
  return options
}

// 与 app/routes/home.tsx 完全一致的 marked 配置
marked.use(
  {
    gfm: true,
    breaks: true,
    renderer: {
      code({ text, lang }) {
        const language = lang && hljs.getLanguage(lang) ? lang : 'plaintext'
        let highlighted
        try {
          highlighted = hljs.highlight(text, { language }).value
        } catch {
          highlighted = text
        }
        return `<pre><code class="hljs language-${language}">${highlighted}</code></pre>`
      },
    },
  },
  markedKatex({
    throwOnError: false,
    output: 'html',
    nonStandard: true,
    strict: 'ignore',
    trust: false,
  })
)

// 与 app/routes/home.tsx 的 normalizeMathDelimiters 保持一致
function normalizeMathDelimiters(markdown) {
  if (!markdown.includes('\\[') && !markdown.includes('\\(')) return markdown

  const codeSegments = []
  const protectedText = markdown.replace(
    /```[\s\S]*?```|~~~[\s\S]*?~~~|`[^`\n]*`/g,
    (segment) => {
      codeSegments.push(segment)
      return `\u0000CODE${codeSegments.length - 1}\u0000`
    }
  )

  const converted = protectedText
    .replace(/\\\[([\s\S]*?)\\\]/g, (_match, body) => `\n\n$$\n${body.trim()}\n$$\n\n`)
    .replace(/\\\(([\s\S]*?)\\\)/g, (_match, body) => `$${body.trim()}$`)

  return converted.replace(/\u0000CODE(\d+)\u0000/g, (_match, index) => codeSegments[Number(index)])
}

function renderMarkdown(markdown, settings) {
  try {
    let content = normalizeMathDelimiters(markdown)
    if (settings.compactMode) {
      content = content
        .replace(/\n{3,}/g, '\n\n')
        .replace(/^\s*\n/gm, '\n')
        .trim()
    }
    if (settings.noHorizontalLine) {
      content = content.replace(/^\s*---+\s*$/gm, '')
      content = content.replace(/^\s*\*\*\*+\s*$/gm, '')
      content = content.replace(/^\s*___+\s*$/gm, '')
    }
    return marked(content)
  } catch {
    return '<p>Markdown 解析错误</p>'
  }
}

const IMAGE_MIME = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.bmp': 'image/bmp',
  '.svg': 'image/svg+xml',
}

// 本地图片直接内联为 data URL，避免 file:// 下 canvas 被跨域污染
async function resolveImageSources(html, baseDir) {
  const sources = new Set(
    [...html.matchAll(/<img[^>]*?\ssrc="([^"]+)"/g)]
      .map((match) => match[1])
      .filter((src) => !/^(?:[a-z]+:|\/\/|#)/i.test(src))
  )
  const dataUrls = new Map()

  for (const src of sources) {
    let relative
    try {
      relative = decodeURIComponent(src)
    } catch {
      relative = src
    }
    const absolute = path.resolve(baseDir, relative)
    if (!existsSync(absolute)) {
      console.warn(`[md2pdf] 图片不存在，已跳过内联: ${absolute}`)
      continue
    }
    const mime = IMAGE_MIME[path.extname(absolute).toLowerCase()] || 'application/octet-stream'
    dataUrls.set(src, `data:${mime};base64,${readFileSync(absolute).toString('base64')}`)
  }

  return html.replace(/<img([^>]*?)\ssrc="([^"]+)"/g, (match, before, src) => {
    const dataUrl = dataUrls.get(src)
    return dataUrl ? `<img${before} src="${dataUrl}"` : match
  })
}

async function buildHtml({ renderedHtml, settings, markdownDir, fontFile }) {
  const appCss = readFileSync(path.join(PROJECT_ROOT, 'app/app.css'), 'utf8')
  const katexCssPath = path.join(PROJECT_ROOT, 'node_modules/katex/dist/katex.min.css')
  const katexFontsUrl = pathToFileURL(path.join(PROJECT_ROOT, 'node_modules/katex/dist/fonts') + path.sep).href
  const katexCss = readFileSync(katexCssPath, 'utf8').replace(/url\(fonts\//g, `url(${katexFontsUrl}`)
  const hljsCss = readFileSync(
    path.join(PROJECT_ROOT, 'node_modules/highlight.js/styles/github.css'),
    'utf8'
  )

  const page = PAGE_DIMENSIONS_CM[settings.pageSize]
  const innerWidth = page.width - (settings.marginHorizontal / 10) * 2

  let customFontFace = ''
  let fontFamily = settings.fontFamily
  if (fontFile) {
    if (!existsSync(fontFile)) fail(`字体文件不存在: ${fontFile}`)
    customFontFace = `@font-face { font-family: 'MD2PDFCustom'; src: url('${pathToFileURL(fontFile).href}'); font-weight: normal; font-style: normal; font-display: block; }`
    fontFamily = `'MD2PDFCustom', ${fontFamily}`
  }

  const previewStyle = [
    `font-size:${settings.fontSize}px`,
    `line-height:${settings.lineHeight}`,
    `font-family:${fontFamily}`,
    `padding:${settings.marginVertical}px ${settings.marginHorizontal}px`,
    `--heading-spacing:${settings.headingSpacing}em`,
  ].join(';')

  const html = await resolveImageSources(renderedHtml, markdownDir)

  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<style>${appCss}</style>
<style>${katexCss}</style>
<style>${hljsCss}</style>
<style>
  html, body { height: auto; background: #ffffff; }
  body { margin: 0; overflow: hidden; }
  .preview-container { overflow: visible; }
  ${customFontFace}
</style>
</head>
<body>
<div class="preview-container${settings.theme === 'dark' ? ' dark' : ''}" style="width:${innerWidth}cm">
  <div class="markdown-preview" style="${previewStyle}">${html}</div>
</div>
</body>
</html>`
}

async function launchBrowser(explicitPath) {
  const { chromium } = await import('playwright-core')
  const baseOptions = { headless: true }
  if (process.platform === 'linux' && process.getuid?.() === 0) {
    baseOptions.args = ['--no-sandbox']
  }

  if (explicitPath) {
    return chromium.launch({ ...baseOptions, executablePath: explicitPath })
  }

  const attempts = [
    { label: '项目内置 Chromium', options: {} },
    { label: '系统 Chrome', options: { channel: 'chrome' } },
    { label: '系统 Edge', options: { channel: 'msedge' } },
  ]
  const errors = []
  for (const attempt of attempts) {
    try {
      const browser = await chromium.launch({ ...baseOptions, ...attempt.options })
      console.log(`[md2pdf] 浏览器: ${attempt.label}`)
      return browser
    } catch (error) {
      errors.push(`${attempt.label}: ${String(error.message).split('\n')[0]}`)
    }
  }
  fail(`无法启动浏览器:\n${errors.join('\n')}`)
}

// 页面内执行：与 app/lib/pdf-export-core/index.ts 的导出流程保持一致
async function renderPdfInPage(page, { settings, scale, filename }) {
  return page.evaluate(
    async ({ settings, scale, filename }) => {
      const PAGE_DIMENSIONS_CM = {
        a4: { width: 21, height: 29.7 },
        a3: { width: 29.7, height: 42 },
        letter: { width: 21.59, height: 27.94 },
        legal: { width: 21.59, height: 35.56 },
      }
      const element = document.querySelector('.markdown-preview')
      if (!element) throw new Error('找不到 .markdown-preview')
      if (!window.html2pdf || !window.html2canvas || !window.jspdf) {
        throw new Error('导出依赖加载失败')
      }

      const pageInfo = PAGE_DIMENSIONS_CM[settings.pageSize] ?? PAGE_DIMENSIONS_CM.a4
      const innerWidth = pageInfo.width - (settings.marginHorizontal / 10) * 2
      const innerHeight = pageInfo.height - (settings.marginVertical / 10) * 2
      const innerRatio = innerWidth > 0 ? innerHeight / innerWidth : 0
      const pageHeightPx = Math.floor((innerHeight * 96) / 2.54)

      function fitOverflowingMath(root) {
        const restored = []
        root.querySelectorAll('.katex-display').forEach((display) => {
          const available = display.clientWidth
          const contentWidth = display.scrollWidth
          if (!available || contentWidth <= available + 1) return
          const katex = display.querySelector('.katex')
          if (!katex) return
          const factor = Math.max(0.45, available / contentWidth)
          if (factor >= 0.999) return
          const current = parseFloat(window.getComputedStyle(katex).fontSize) || 16
          restored.push({ element: katex, fontSize: katex.style.fontSize })
          katex.style.fontSize = `${current * factor}px`
        })
        return () => {
          restored.forEach(({ element: node, fontSize }) => {
            node.style.fontSize = fontSize
          })
        }
      }

      try {
        await document.fonts?.ready
      } catch {
        /* ignore */
      }

      const restoreMath = fitOverflowingMath(element)
      let exportContainer = null

      try {
        const pdfOptions = {
          margin: [
            settings.marginVertical / 10,
            settings.marginHorizontal / 10,
            settings.marginVertical / 10,
            settings.marginHorizontal / 10,
          ],
          filename,
          enableLinks: false,
          image: { type: 'jpeg', quality: 0.98 },
          html2canvas: { scale, useCORS: true, logging: false },
          jsPDF: { unit: 'cm', format: settings.pageSize, orientation: 'portrait' },
          pagebreak: {
            mode: ['css', 'legacy'],
            avoid: [
              'p',
              'h1',
              'h2',
              'h3',
              'h4',
              'h5',
              'h6',
              'li',
              'blockquote',
              'pre',
              'table',
              'tr',
              'img',
              '.katex-display',
            ],
          },
        }

        const containerWorker = window.html2pdf().set(pdfOptions).from(element)
        await containerWorker.toContainer()
        exportContainer = await containerWorker.get('container')
        if (!exportContainer) throw new Error('html2pdf 没有返回导出容器')

        const exportWidth = exportContainer.scrollWidth
        const exportHeight = exportContainer.scrollHeight
        const containerRect = exportContainer.getBoundingClientRect()
        const pageLinks = Array.from(exportContainer.querySelectorAll('a[href]')).flatMap((anchor) =>
          Array.from(anchor.getClientRects()).map((rect) => ({
            href: anchor.href,
            x: rect.left - containerRect.left,
            y: rect.top - containerRect.top,
            width: rect.width,
            height: rect.height,
          }))
        )
        const pageCanvasHeight = Math.floor(Math.floor(exportWidth * scale) * innerRatio)
        const pageRenderHeightCss = pageCanvasHeight / scale
        const pageCount = Math.max(1, Math.ceil(exportHeight / Math.max(pageHeightPx, 1)))

        const pdf = new window.jspdf.jsPDF({
          unit: 'cm',
          format: settings.pageSize,
          orientation: 'portrait',
        })

        for (let pageIndex = 0; pageIndex < pageCount; pageIndex++) {
          const pageY = pageIndex * pageHeightPx
          const cropHeight = Math.min(pageRenderHeightCss, exportHeight - pageY)
          const pageCanvas = await window.html2canvas(exportContainer, {
            scale,
            useCORS: true,
            logging: false,
            backgroundColor: '#ffffff',
            x: 0,
            y: pageY,
            width: exportWidth,
            height: cropHeight,
            windowWidth: document.documentElement.clientWidth,
            windowHeight: document.documentElement.clientHeight,
            scrollX: 0,
            scrollY: 0,
          })

          const imageHeightCm =
            pageCanvas.height < pageCanvasHeight
              ? Math.min(innerHeight, (pageCanvas.height / pageCanvas.width) * innerWidth)
              : innerHeight
          if (pageIndex > 0) pdf.addPage()
          pdf.addImage(
            pageCanvas.toDataURL('image/jpeg', 0.98),
            'JPEG',
            settings.marginHorizontal / 10,
            settings.marginVertical / 10,
            innerWidth,
            imageHeightCm
          )

          const pageScaleX = innerWidth / exportWidth
          const pageScaleY = imageHeightCm / cropHeight
          for (const link of pageLinks) {
            const visibleTop = Math.max(link.y, pageY)
            const visibleBottom = Math.min(link.y + link.height, pageY + cropHeight)
            if (visibleBottom <= visibleTop || link.width <= 0) continue
            pdf.setPage(pageIndex + 1)
            pdf.link(
              settings.marginHorizontal / 10 + link.x * pageScaleX,
              settings.marginVertical / 10 + (visibleTop - pageY) * pageScaleY,
              link.width * pageScaleX,
              (visibleBottom - visibleTop) * pageScaleY,
              { url: link.href }
            )
          }

          pageCanvas.width = 0
          pageCanvas.height = 0
        }

        const dataUri = pdf.output('datauristring')
        return {
          success: true,
          dataUri,
          pageCount,
          exportWidth,
          exportHeight,
          containerX: containerRect.x,
          containerY: containerRect.y,
          viewportWidth: document.documentElement.clientWidth,
        }
      } finally {
        exportContainer?.parentElement?.remove()
        restoreMath()
      }
    },
    { settings, scale, filename }
  )
}

async function main() {
  const options = await parseArgs(process.argv.slice(2))
  const inputPath = path.resolve(options.input)
  if (!existsSync(inputPath)) fail(`输入文件不存在: ${inputPath}`)

  const outputPath = path.resolve(options.output || inputPath.replace(/\.(md|markdown|txt)$/i, '') + '.pdf')
  const filename = path.basename(outputPath)

  const markdown = await readFile(inputPath, 'utf8')
  const renderedHtml = renderMarkdown(markdown, options.settings)
  const html = await buildHtml({
    renderedHtml,
    settings: options.settings,
    markdownDir: path.dirname(inputPath),
    fontFile: options.fontFile,
  })

  const tempDir = await mkdtemp(path.join(os.tmpdir(), 'md2pdf-'))
  const htmlPath = path.join(tempDir, 'index.html')
  await writeFile(htmlPath, html, 'utf8')

  const browser = await launchBrowser(options.browser)
  const startedAt = Date.now()

  try {
    const page = await browser.newPage({
      viewport: { width: 1280, height: 900 },
      deviceScaleFactor: 1,
    })
    await page.goto(pathToFileURL(htmlPath).href, { waitUntil: 'load' })
    await page.evaluate(async () => {
      try {
        await document.fonts?.ready
      } catch {
        /* ignore */
      }
      await Promise.all(
        Array.from(document.images).map((image) =>
          image.complete
            ? Promise.resolve()
            : new Promise((resolve) => {
                image.onload = resolve
                image.onerror = resolve
              })
        )
      )
    })

    await page.addScriptTag({
      path: path.join(PROJECT_ROOT, 'node_modules/html2canvas/dist/html2canvas.min.js'),
    })
    await page.addScriptTag({
      path: path.join(PROJECT_ROOT, 'node_modules/jspdf/dist/jspdf.umd.min.js'),
    })
    await page.addScriptTag({
      path: path.join(PROJECT_ROOT, 'node_modules/html2pdf.js/dist/html2pdf.bundle.min.js'),
    })

    const result = await renderPdfInPage(page, {
      settings: options.settings,
      scale: options.scale,
      filename,
    })
    if (!result.success) throw new Error('导出失败')

    const base64 = result.dataUri.split(',')[1]
    const buffer = Buffer.from(base64, 'base64')
    await writeFile(outputPath, buffer)

    const elapsed = ((Date.now() - startedAt) / 1000).toFixed(1)
    console.log(
      `[md2pdf] 完成: ${outputPath} | ${result.pageCount} 页 | ${(buffer.length / 1024).toFixed(0)} KB | ${elapsed}s`
    )

    if (options.diagnostics) {
      const diagnostics = [
        `input: ${inputPath}`,
        `output: ${outputPath}`,
        `settings: ${JSON.stringify(options.settings, null, 2)}`,
        `scale: ${options.scale}`,
        `pages: ${result.pageCount}`,
        `exportSize: ${result.exportWidth} x ${result.exportHeight}px`,
        `containerOffset: ${result.containerX}, ${result.containerY}`,
        `viewportWidth: ${result.viewportWidth}`,
        `bytes: ${buffer.length}`,
      ].join('\n')
      await writeFile(options.diagnostics, diagnostics, 'utf8')
      console.log(`[md2pdf] 诊断信息: ${options.diagnostics}`)
    }
  } finally {
    await browser.close()
    await rm(tempDir, { recursive: true, force: true })
  }
}

main().catch((error) => {
  console.error('[md2pdf] 失败:', error)
  process.exit(1)
})
