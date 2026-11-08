/**
 * 测试产物落盘位置（防止日常 `pnpm test` / `pnpm test:e2e` 改写已归档的 reports/**）。
 *
 * - 缺省：只写到被 git 忽略的 test-results/ 下（随时可被覆盖、被 Playwright 清空）。
 * - 归档：显式设置 `GS_REPORT_DATE=YYYY-MM-DD` 时，额外写到 reports/ 下带日期的文件/目录。
 *   已存在的归档文本报告不会被覆盖，除非同时设置 `GS_REPORT_OVERWRITE=1`。
 *
 * 示例：`GS_REPORT_DATE=2026-11-07 pnpm test && GS_REPORT_DATE=2026-11-07 pnpm test:e2e`
 */
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'

const ROOT = process.cwd()
const raw = process.env.GS_REPORT_DATE

/** 归档日期；未设置或格式不对时为 null（不归档） */
export const REPORT_DATE: string | null = raw && /^\d{4}-\d{2}-\d{2}$/.test(raw) ? raw : null

export const SCRATCH_DIR = path.join(ROOT, 'test-results')

/** 写一份文本报告：总是写 test-results/<scratchName>；设置归档日期时再写 reports/<archiveName(date)> */
export function writeTextReport(scratchName: string, archiveName: (date: string) => string, content: string): void {
  const scratch = path.join(SCRATCH_DIR, scratchName)
  mkdirSync(path.dirname(scratch), { recursive: true })
  writeFileSync(scratch, content, 'utf8')
  if (!REPORT_DATE) return
  const archive = path.join(ROOT, 'reports', archiveName(REPORT_DATE))
  if (existsSync(archive) && process.env.GS_REPORT_OVERWRITE !== '1') {
    console.warn(`[report] ${path.relative(ROOT, archive)} 已存在，未覆盖（需要覆盖请设 GS_REPORT_OVERWRITE=1）`)
    return
  }
  mkdirSync(path.dirname(archive), { recursive: true })
  writeFileSync(archive, content, 'utf8')
}

/** E2E 截图归档目录：设置归档日期时为 reports/e2e-<date>/，否则 null（调用方改用 testInfo.outputPath） */
export function e2eArchiveDir(): string | null {
  if (!REPORT_DATE) return null
  const dir = path.join(ROOT, 'reports', `e2e-${REPORT_DATE}`)
  mkdirSync(dir, { recursive: true })
  return dir
}
