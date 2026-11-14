/**
 * 构建产物与源码扫描（M3-6 §19.2）：高德只由站点函数调用，前端不含高德域名与 Key 的环境变量名。
 * 分别构建 local（默认）与 site 两种模式到临时目录（不动 dist/，不影响同时跑的预览与 E2E），
 * 扫描全部产物文本。没有真实 Key，查字符串 restapi.amap.com 与 AMAP_KEY。
 */
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { afterAll, describe, expect, it } from 'vitest'

const ROOT = process.cwd()
const FORBIDDEN = ['restapi.amap.com', 'AMAP_KEY', 'amap.com/v3']
const TEXT_EXT = /\.(js|mjs|css|html|json|webmanifest|svg|txt|map)$/

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name)
    return statSync(full).isDirectory() ? walk(full) : [full]
  })
}

function hits(files: string[]): string[] {
  const out: string[] = []
  for (const file of files) {
    if (!TEXT_EXT.test(file)) continue
    const text = readFileSync(file, 'utf8')
    for (const word of FORBIDDEN) if (text.includes(word)) out.push(`${path.relative(ROOT, file)} 含 ${word}`)
  }
  return out
}

const tmpDirs: string[] = []
afterAll(() => {
  for (const dir of tmpDirs) rmSync(dir, { recursive: true, force: true })
})

describe('前端源码不含高德域名与 Key 变量名', () => {
  it('src/、index.html、public/ 全部扫描', () => {
    const files = [...walk(path.join(ROOT, 'src')), ...walk(path.join(ROOT, 'public')), path.join(ROOT, 'index.html')]
    expect(hits(files)).toEqual([])
  })
})

describe('构建产物不含高德域名与 Key 变量名', () => {
  for (const mode of ['local', 'site']) {
    it(`VITE_DATA_MODE=${mode}：产物目录里没有 ${FORBIDDEN.join(' / ')}`, () => {
      const outDir = mkdtempSync(path.join(os.tmpdir(), `gs-build-${mode}-`))
      tmpDirs.push(outDir)
      execFileSync('pnpm', ['exec', 'vite', 'build', '--outDir', outDir, '--emptyOutDir'], {
        cwd: ROOT,
        env: { ...process.env, VITE_DATA_MODE: mode },
        stdio: 'pipe',
        timeout: 170_000,
      })
      const files = walk(outDir)
      expect(files.some((f) => f.endsWith('.js'))).toBe(true)
      expect(hits(files)).toEqual([])
    }, 180_000)
  }
})
