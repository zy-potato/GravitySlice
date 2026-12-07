/**
 * 首包预算守卫（V1.1-7，DATA §40.4）：
 * 用 Vite JS API 把生产构建输出到系统临时目录（不写仓库 dist/），解析 index.html 的入口脚本与
 * modulepreload，再递归跟随分块里的静态 import（不跟 import() 动态导入），
 * 首包 = 这些 JS 的 gzip 合计，预算 < 150KB。CSS 另行报告、不设预算。
 * 唯一临时目录（mkdtemp）避免与 build-artifact 等用例互相干扰。
 */
import { mkdtempSync, readFileSync, rmSync, readdirSync, statSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { gzipSync } from 'node:zlib'

import { build } from 'vite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const ROOT = process.cwd()
const BUDGET = 150 * 1024
const BUDGET_ALL = 210 * 1024

/** 分块文件名（含 assets/ 目录）是否为数据层分块 local-backend-* */
const isBackend = (name: string) => path.basename(name).startsWith('local-backend-')

function splitTotals(chunks: { name: string; gzip: number }[]) {
  const backend = chunks.filter((c) => isBackend(c.name)).reduce((s, c) => s + c.gzip, 0)
  const all = chunks.reduce((s, c) => s + c.gzip, 0)
  return { ui: all - backend, backend, all }
}

const gz = (file: string) => gzipSync(readFileSync(file)).length
const kb = (n: number) => `${(n / 1024).toFixed(1)}KB`

function walkFiles(dir: string): string[] {
  const out: string[] = []
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name)
    if (statSync(full).isDirectory()) out.push(...walkFiles(full))
    else out.push(full)
  }
  return out
}

/** 静态 import：`from"./x.js"`、`import"./x.js"`；排除 import("...") 动态导入 */
function staticImports(code: string): string[] {
  const out: string[] = []
  const re = /(?:\bfrom\s*|\bimport\s*)(["'])(\.{1,2}\/[^"']+\.js)\1/g
  for (const m of code.matchAll(re)) {
    // `import("./x.js")` 在 import 后是括号而非引号，正则不会匹配，动态导入自然排除
    if (m[2]) out.push(m[2])
  }
  return out
}

/** 动态 import：`import("./x.js")`（Vite 包在 __vitePreload 里也照样匹配） */
function dynamicImports(code: string): string[] {
  const out: string[] = []
  for (const m of code.matchAll(/\bimport\(\s*(["'])(\.{1,2}\/[^"']+\.js)\1\s*\)/g)) if (m[2]) out.push(m[2])
  return out
}

function firstLoad(
  dir: string,
  entryHtml = 'index.html',
  opts: { followDynamic?: boolean } = {},
): { chunks: { name: string; gzip: number; abs: string }[]; total: number; css: number } {
  const html = readFileSync(path.join(dir, entryHtml), 'utf8')
  const entries = new Set<string>()
  for (const m of html.matchAll(/<script\b[^>]*\btype="module"[^>]*\bsrc="([^"]+)"/g)) if (m[1]) entries.add(m[1])
  for (const m of html.matchAll(/<link\b[^>]*\brel="modulepreload"[^>]*\bhref="([^"]+)"/g)) if (m[1]) entries.add(m[1])
  const seen = new Map<string, number>()
  const visit = (abs: string) => {
    if (seen.has(abs)) return
    seen.set(abs, gz(abs))
    const code = readFileSync(abs, 'utf8')
    const rels = opts.followDynamic ? [...staticImports(code), ...dynamicImports(code)] : staticImports(code)
    for (const rel of rels) visit(path.resolve(path.dirname(abs), rel))
  }
  for (const href of entries) visit(path.join(dir, href.replace(/^\//, '')))
  const chunks = [...seen]
    .map(([abs, gzip]) => ({ name: path.relative(dir, abs), gzip, abs }))
    .sort((a, b) => b.gzip - a.gzip)
  let css = 0
  for (const f of walkFiles(dir)) {
    if (f.endsWith('.css')) css += gz(f)
  }
  return { chunks, total: chunks.reduce((s, c) => s + c.gzip, 0), css }
}

async function runProdBuild(dir: string, dataMode?: 'local' | 'api'): Promise<void> {
  // vitest 下 NODE_ENV='test'，React 等依赖会走开发版；构建期间强制 production，结束后严格恢复
  const prevNodeEnv = process.env.NODE_ENV
  const prevDataMode = process.env.VITE_DATA_MODE
  process.env.NODE_ENV = 'production'
  if (dataMode === undefined) delete process.env.VITE_DATA_MODE
  else process.env.VITE_DATA_MODE = dataMode
  try {
    await build({
      root: ROOT,
      configFile: path.join(ROOT, 'vite.config.ts'),
      mode: 'production',
      logLevel: 'silent',
      build: { outDir: dir, emptyOutDir: true, reportCompressedSize: false, copyPublicDir: false },
    })
  } finally {
    if (prevNodeEnv === undefined) delete process.env.NODE_ENV
    else process.env.NODE_ENV = prevNodeEnv
    if (prevDataMode === undefined) delete process.env.VITE_DATA_MODE
    else process.env.VITE_DATA_MODE = prevDataMode
  }
}

describe('静态 import 解析', () => {
  it('动态 import() 单独解析（后台独占包口径用）', () => {
    const code = 'const a=()=>__vitePreload(()=>import("./lazy.js"),[]);const b=()=>import(\'./other.js\');import"./side.js"'
    expect(dynamicImports(code)).toEqual(['./lazy.js', './other.js'])
  })

  it('跟随 from / 副作用 import，忽略动态 import()', () => {
    const code = 'import{a as b}from"./a.js";import"./side.js";const x=()=>import("./lazy.js");export{b}'
    expect(staticImports(code)).toEqual(['./a.js', './side.js'])
  })
})

describe('首包口径拆分', () => {
  it('local-backend-* 单独统计，其余算界面+框架', () => {
    const chunks = [
      { name: 'assets/index-a.js', gzip: 100 },
      { name: 'assets/local-backend-b.js', gzip: 40 },
      { name: 'assets/vendor-local-backend-c.js', gzip: 7 },
    ]
    expect(splitTotals(chunks)).toEqual({ ui: 107, backend: 40, all: 147 })
  })
})

describe('首包预算（DATA §40.4）', () => {
  let outDir = ''

  beforeAll(async () => {
    outDir = mkdtempSync(path.join(os.tmpdir(), 'gs-bundle-budget-'))
    await runProdBuild(outDir)
  }, 120_000)

  afterAll(() => {
    if (outDir) rmSync(outDir, { recursive: true, force: true })
  })

  it('首包口径：除 local-backend-* 外 < 150KB（硬验收），全口径 < 210KB（回归上限）', () => {
    const { chunks, css } = firstLoad(outDir)
    const { ui, backend, all } = splitTotals(chunks)
    const detail = chunks.map((c) => `  ${c.name}  ${kb(c.gzip)}${isBackend(c.name) ? '  [local-backend]' : ''}`).join('\n')
    const msg =
      `首包 JS gzip（NODE_ENV=production）：界面+框架 ${kb(ui)}（预算 150KB）｜local-backend ${kb(backend)}｜全口径 ${kb(all)}（上限 210KB）｜CSS 另计 ${kb(css)}\n${detail}`
    expect(chunks.length, '没解析到入口脚本').toBeGreaterThan(0)
    expect(
      chunks.some((c) => isBackend(c.name)),
      `缺少 local-backend 分块配置：首包静态链里没有 local-backend-* 分块，口径失效\n${msg}`,
    ).toBe(true)
    expect(ui, msg).toBeLessThan(BUDGET)
    expect(all, msg).toBeLessThan(BUDGET_ALL)
  }, 60_000)
})

describe('首包预算（VITE_DATA_MODE=api，DATA §41.5）', () => {
  const MEMORY_AND_DEMO_MARKERS = [
    'gs-auth-v1:',
    'pbkdf2-sha256',
    'demo-v-',
    'demo-s-',
    '刚开完会想透口气',
    'X-Visitor-Key',
    '引力号号段已耗尽',
  ]
  let apiOutDir = ''

  beforeAll(async () => {
    apiOutDir = mkdtempSync(path.join(os.tmpdir(), 'gs-bundle-budget-api-'))
    await runProdBuild(apiOutDir, 'api')
  }, 120_000)

  afterAll(() => {
    if (apiOutDir) rmSync(apiOutDir, { recursive: true, force: true })
  })

  it('全口径首包 < 150KB gzip，不含 local-backend-* 分块，且不含内存/演示逻辑', () => {
    const { chunks, total, css } = firstLoad(apiOutDir)
    const detail = chunks.map((c) => `  ${c.name}  ${kb(c.gzip)}`).join('\n')
    const msg = `api 构建首包 JS gzip（NODE_ENV=production）：全口径 ${kb(total)}（预算 150KB）｜CSS 另计 ${kb(css)}\n${detail}`

    expect(chunks.length, '没解析到入口脚本').toBeGreaterThan(0)
    expect(chunks.some((c) => isBackend(c.name)), `静态链不应出现 local-backend-* 分块\n${msg}`).toBe(false)

    const allFiles = walkFiles(apiOutDir)
    expect(allFiles.some((f) => isBackend(f)), `输出目录不应包含 local-backend-* 分块\n${msg}`).toBe(false)

    expect(total, msg).toBeLessThan(BUDGET)

    const firstLoadCode = chunks.map((c) => readFileSync(c.abs, 'utf8')).join('\n')
    expect(firstLoadCode, 'api 首包应包含 HttpApi 适配器').toContain('x-gs-requested-with')
    for (const marker of MEMORY_AND_DEMO_MARKERS) {
      expect(firstLoadCode, `api 首包不应包含内存/演示逻辑标记：${marker}`).not.toContain(marker)
    }

    // V1.2-7b：主站 index.html 静态链零后台混入（0B 后台增量），且 admin/index.html 独立产物与安全守卫达标
    expect(
      chunks.some((c) => path.basename(c.name).startsWith('admin-')),
      `index.html 静态链不应包含任何 admin-* 分块\n${msg}`,
    ).toBe(false)
    expect(firstLoadCode, 'index.html 首包不应出现 x-gs-admin-token').not.toContain('x-gs-admin-token')
    expect(firstLoadCode, 'index.html 首包不应出现 gs.admin.token').not.toContain('gs.admin.token')

    const mainChunkSet = new Set(chunks.map((c) => c.name))
    // V1.3-4c（契约 §5.4）：/admin/ 独占包口径含后台入口能到达的全部分块（静态 + 懒加载），数据总览自绘 SVG 不引图表库
    const adminLoad = firstLoad(apiOutDir, path.join('admin', 'index.html'), { followDynamic: true })
    // 首屏口径（只跟静态 import）：含共享 React 的后台首屏 < 100KB
    const adminFirst = firstLoad(apiOutDir, path.join('admin', 'index.html'))
    const adminExclusive = adminLoad.chunks
      .filter((c) => !mainChunkSet.has(c.name))
      .reduce((s, c) => s + c.gzip, 0)
    const adminDetail = adminLoad.chunks
      .map((c) => `  ${c.name}  ${kb(c.gzip)}${mainChunkSet.has(c.name) ? '  [shared-vendor]' : ''}`)
      .join('\n')
    const adminMsg =
      `admin 独立入口 JS gzip：后台独占（含懒块）${kb(adminExclusive)}（预算 60KB）｜首屏含共享 React ${kb(adminFirst.total)}（上限 100KB）｜全部分块 ${kb(adminLoad.total)}\n${adminDetail}`
    expect(adminLoad.chunks.length, '没解析到 admin/index.html 入口脚本').toBeGreaterThan(0)
    expect(adminExclusive, adminMsg).toBeLessThan(60 * 1024)
    expect(adminFirst.total, adminMsg).toBeLessThan(100 * 1024)

    // 全产物与源码安全守卫：禁止任何 VITE_ADMIN_* 或默认管理员口令泄露进前端构建产物；
    // V1.4-5 D3 守卫：api 产物严禁包含「本机演示账号」一键登录与已移除的「先逛逛」游客入口
    for (const f of allFiles.filter((p) => /\.(js|html|css)$/.test(p))) {
      const content = readFileSync(f, 'utf8')
      expect(content, `构建产物不得泄露 VITE_ADMIN：${f}`).not.toContain('VITE_ADMIN')
      expect(content, `构建产物不得打包服务端默认管理员口令：${f}`).not.toContain('dev-local-admin-token')
      expect(content, `构建产物不得泄露 GS_ADMIN_TOKEN：${f}`).not.toContain('GS_ADMIN_TOKEN')
      if (f.endsWith('.js') || f.endsWith('.html')) {
        expect(content, `api 构建产物严禁包含 D3 本机演示登录入口：${f}`).not.toContain('login-demo-account')
        expect(content, `api 构建产物严禁包含 D3 本机演示登录文案：${f}`).not.toContain('本机演示账号一键登录')
        expect(content, `api 构建产物严禁包含 D3 演示邮箱字面量：${f}`).not.toContain('demo@gravityslice.local')
        expect(content, `api 构建产物严禁残留游客「先逛逛」入口：${f}`).not.toContain('login-guest-enter')
        expect(content, `api 构建产物严禁残留「先逛逛」文案：${f}`).not.toContain('先逛逛')
      }
    }
    for (const srcFile of walkFiles(path.join(ROOT, 'src')).filter((p) => /\.(ts|tsx)$/.test(p))) {
      const srcContent = readFileSync(srcFile, 'utf8')
      expect(srcContent, `src/ 源码严禁读取 VITE_ADMIN：${srcFile}`).not.toContain('VITE_ADMIN')
      if (srcFile.startsWith(path.join(ROOT, 'src', 'app') + path.sep)) {
        expect(srcContent, `src/app/ 严禁调用已退役的 ensureVisitor：${srcFile}`).not.toMatch(/\bensureVisitor\s*\(/)
        expect(srcContent, `src/app/ 严禁残留 enterAsNewVisitor：${srcFile}`).not.toContain('enterAsNewVisitor')
      }
    }
  }, 60_000)
})
