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

let outDir = ''
let prevNodeEnv: string | undefined
const gz = (file: string) => gzipSync(readFileSync(file)).length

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

function firstLoad(): { chunks: { name: string; gzip: number }[]; total: number; css: number } {
  const html = readFileSync(path.join(outDir, 'index.html'), 'utf8')
  const entries = new Set<string>()
  for (const m of html.matchAll(/<script\b[^>]*\btype="module"[^>]*\bsrc="([^"]+)"/g)) if (m[1]) entries.add(m[1])
  for (const m of html.matchAll(/<link\b[^>]*\brel="modulepreload"[^>]*\bhref="([^"]+)"/g)) if (m[1]) entries.add(m[1])
  const seen = new Map<string, number>()
  const visit = (abs: string) => {
    if (seen.has(abs)) return
    seen.set(abs, gz(abs))
    for (const rel of staticImports(readFileSync(abs, 'utf8'))) visit(path.resolve(path.dirname(abs), rel))
  }
  for (const href of entries) visit(path.join(outDir, href.replace(/^\//, '')))
  const chunks = [...seen].map(([abs, gzip]) => ({ name: path.relative(outDir, abs), gzip })).sort((a, b) => b.gzip - a.gzip)
  let css = 0
  const walk = (d: string) => {
    for (const n of readdirSync(d)) {
      const f = path.join(d, n)
      if (statSync(f).isDirectory()) walk(f)
      else if (n.endsWith('.css')) css += gz(f)
    }
  }
  walk(outDir)
  return { chunks, total: chunks.reduce((s, c) => s + c.gzip, 0), css }
}

describe('静态 import 解析', () => {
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
  beforeAll(async () => {
    outDir = mkdtempSync(path.join(os.tmpdir(), 'gs-bundle-budget-'))
    // vitest 下 NODE_ENV='test'，React 等依赖会走开发版；构建期间强制 production，结束后恢复
    prevNodeEnv = process.env.NODE_ENV
    process.env.NODE_ENV = 'production'
    try {
      await build({
        root: ROOT,
        configFile: path.join(ROOT, 'vite.config.ts'),
        mode: 'production',
        logLevel: 'silent',
        build: { outDir, emptyOutDir: true, reportCompressedSize: false, copyPublicDir: false },
      })
    } finally {
      if (prevNodeEnv === undefined) delete process.env.NODE_ENV
      else process.env.NODE_ENV = prevNodeEnv
    }
  }, 120_000)

  afterAll(() => {
    if (outDir) rmSync(outDir, { recursive: true, force: true })
  })

  it('首包口径：除 local-backend-* 外 < 150KB（硬验收），全口径 < 210KB（回归上限）', () => {
    const { chunks, css } = firstLoad()
    const { ui, backend, all } = splitTotals(chunks)
    const kb = (n: number) => `${(n / 1024).toFixed(1)}KB`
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
