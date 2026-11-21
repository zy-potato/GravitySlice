/**
 * 构建产物与源码扫描（M3-6 §19.2、M4-1a）：
 * - 高德只由站点函数调用，前端不含高德域名与 Key 的环境变量名（扫描 restapi.amap.com、AMAP_KEY、amap.com/v3）。
 * - 分别构建 local（默认）与 site 两种模式到临时目录（不动 dist/，不影响同时跑的预览与 E2E），
 *   同时核验 PWA manifest、图标产物、index.html 引用，以及 /design 已彻底移出生产包。
 * - 核验前端与数据层共用常量单源引用（CITY_RADIUS、ASPECT_RATIO）。
 */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { ASPECT_RATIO } from '@/app/plaza/crop'
import { CITY_RADIUS } from '@/components/format'
import { CITY_RADIUS_METERS, POST_ASPECT_RATIOS } from '@/data'

const ROOT = process.cwd()
const FORBIDDEN = ['restapi.amap.com', 'AMAP_KEY', 'amap.com/v3']
const DESIGN_LEAKS = ['design-video-players', 'DesignPage', '/design']
const TEXT_EXT = /\.(js|mjs|css|html|json|webmanifest|svg|txt|map)$/

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name)
    return statSync(full).isDirectory() ? walk(full) : [full]
  })
}

function hits(files: string[], words: string[] = FORBIDDEN): string[] {
  const out: string[] = []
  for (const file of files) {
    if (!TEXT_EXT.test(file)) continue
    const text = readFileSync(file, 'utf8')
    for (const word of words) if (text.includes(word)) out.push(`${path.relative(ROOT, file)} 含 ${word}`)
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

describe('前端与数据层共用常量单源引用', () => {
  it('CITY_RADIUS 与 ASPECT_RATIO 严格引用自 @/data', () => {
    expect(CITY_RADIUS).toBe(CITY_RADIUS_METERS)
    expect(ASPECT_RATIO).toBe(POST_ASPECT_RATIOS)
  })
})

describe('构建产物校验（local 与 site）', () => {
  for (const mode of ['local', 'site'] as const) {
    describe(`VITE_DATA_MODE=${mode}`, () => {
      let outDir = ''
      let files: string[] = []

      beforeAll(() => {
        outDir = mkdtempSync(path.join(os.tmpdir(), `gs-build-${mode}-`))
        tmpDirs.push(outDir)
        // Vitest 会注入 NODE_ENV=test / VITEST，导致 vite build 误按非生产模式打包（import.meta.env.DEV=true），此处清理以还原真实 pnpm build
        const buildEnv: NodeJS.ProcessEnv = { ...process.env, VITE_DATA_MODE: mode }
        delete buildEnv.NODE_ENV
        delete buildEnv.VITEST
        execFileSync('pnpm', ['exec', 'vite', 'build', '--mode', 'production', '--outDir', outDir, '--emptyOutDir'], {
          cwd: ROOT,
          env: buildEnv,
          stdio: 'pipe',
          timeout: 170_000,
        })
        files = walk(outDir)
      }, 180_000)

      it(`产物目录里没有 ${FORBIDDEN.join(' / ')}`, () => {
        expect(files.some((f) => f.endsWith('.js'))).toBe(true)
        expect(hits(files)).toEqual([])
      })

      it('包含合法 manifest.webmanifest、声明图标与 index.html 引用', () => {
        const manifestPath = path.join(outDir, 'manifest.webmanifest')
        expect(existsSync(manifestPath)).toBe(true)
        const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as {
          display?: unknown
          name?: unknown
          short_name?: unknown
          icons?: Array<{ src?: unknown }>
        }
        expect(manifest.display).toBe('standalone')
        expect(typeof manifest.name === 'string' && manifest.name.trim().length > 0).toBe(true)
        expect(typeof manifest.short_name === 'string' && manifest.short_name.trim().length > 0).toBe(true)
        expect(Array.isArray(manifest.icons) && manifest.icons.length > 0).toBe(true)

        for (const icon of manifest.icons ?? []) {
          expect(typeof icon.src === 'string' && icon.src.length > 0).toBe(true)
          const rel = (icon.src as string).replace(/^\/+/, '')
          const iconPath = path.join(outDir, rel)
          expect(existsSync(iconPath), `缺少 manifest 图标 ${icon.src}`).toBe(true)
          expect(statSync(iconPath).size, `图标文件为空 ${icon.src}`).toBeGreaterThan(0)
        }

        const html = readFileSync(path.join(outDir, 'index.html'), 'utf8')
        expect(html).toContain('/manifest.webmanifest')
        expect(html).toContain('/apple-touch-icon.png')
        expect(existsSync(path.join(outDir, 'apple-touch-icon.png'))).toBe(true)
      })

      it(`所有产出的 .js 文件不含 ${DESIGN_LEAKS.join(' / ')}（/design 已移出生产包）`, () => {
        const jsFiles = files.filter((f) => f.endsWith('.js'))
        expect(jsFiles.length).toBeGreaterThan(0)
        expect(hits(jsFiles, DESIGN_LEAKS)).toEqual([])
      })
    })
  }
})
