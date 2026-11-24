/**
 * 专属引力号（sliceId）校验、靓号预留池判定与随机生成（DATA.md §32.1）。
 * 平台无关：纯 TypeScript，不依赖 DOM / React / Node API。
 */

export const SLICE_ID_PREFIXES = ['XL', 'GS'] as const
export type SliceIdPrefix = (typeof SLICE_ID_PREFIXES)[number]
export const SLICE_ID_PATTERN = /^(XL|GS)\d{8}$/

export type ReservedSliceIdReason =
  | 'all_zero'
  | 'low_number'
  | 'round_million'
  | 'repeating'
  | 'sequential'
  | 'pattern'
  | 'auspicious'

export interface SliceIdInspection {
  valid: boolean
  normalized: string
  reserved: boolean
  reservedReason: ReservedSliceIdReason | null
  reservedLabel: string | null
}

const RESERVED_LABELS: Readonly<Record<ReservedSliceIdReason, string>> = Object.freeze({
  all_zero: '全零预留号',
  low_number: '极小号段预留号',
  round_million: '整号预留号',
  repeating: '连同豹子预留号',
  sequential: '顺子连号预留号',
  pattern: '对称规律预留号',
  auspicious: '纪念连号预留号',
})

/** 去首尾空白并转大写 */
export function normalizeSliceId(input: string): string {
  return typeof input === 'string' ? input.trim().toUpperCase() : ''
}

/** 严格匹配规范大写引力号 /^(XL|GS)\d{8}$/ */
export function isValidSliceId(input: unknown): input is string {
  return typeof input === 'string' && SLICE_ID_PATTERN.test(input)
}

function hasSequentialSix(digits: string): boolean {
  for (let start = 0; start <= 2; start += 1) {
    let asc = true
    let desc = true
    for (let offset = 0; offset < 5; offset += 1) {
      const diff = digits.charCodeAt(start + offset + 1) - digits.charCodeAt(start + offset)
      if (diff !== 1) asc = false
      if (diff !== -1) desc = false
      if (!asc && !desc) break
    }
    if (asc || desc) return true
  }
  return false
}

function isSymmetricPattern(d: string): boolean {
  const d0 = d[0]
  const d1 = d[1]
  const d2 = d[2]
  const d3 = d[3]
  const d4 = d[4]
  const d5 = d[5]
  const d6 = d[6]
  const d7 = d[7]
  // AABBCCDD（四组相邻成对）
  if (d0 === d1 && d2 === d3 && d4 === d5 && d6 === d7) return true
  // AAAABBBB（前四同 + 后四同）
  if (d0 === d1 && d1 === d2 && d2 === d3 && d4 === d5 && d5 === d6 && d6 === d7) return true
  // ABABABAB（双位四连循环）
  if (d0 === d2 && d2 === d4 && d4 === d6 && d1 === d3 && d3 === d5 && d5 === d7) return true
  // ABCDABCD（前四后四重复）
  if (d0 === d4 && d1 === d5 && d2 === d6 && d3 === d7) return true
  // ABCDDCBA（8 位回文）
  if (d0 === d7 && d1 === d6 && d2 === d5 && d3 === d4) return true
  return false
}

function classifyReservedDigits(digits: string): ReservedSliceIdReason | null {
  // 1. 全零（00000000）
  if (digits === '00000000') return 'all_zero'
  // 2. 前 5 位及以上为 0 的极小号段（00000001–00000999）
  if (digits.startsWith('00000')) return 'low_number'
  // 3. 后 5 位及以上全 0 的整十万/百万/千万号（如 10000000、52000000）
  if (digits.endsWith('00000')) return 'round_million'
  // 4a. 任意连续 >= 5 位相同数字（如 88888888、12388888）
  if (/(\d)\1{4}/.test(digits)) return 'repeating'
  // 5. 连续 >= 6 位严格递增或严格递减（如 01234567、12345678、87654321、00123456）
  if (hasSequentialSix(digits)) return 'sequential'
  // 6. 对称规律号（AABBCCDD / AAAABBBB / ABABABAB / ABCDABCD / ABCDDCBA）
  if (isSymmetricPattern(digits)) return 'pattern'
  // 4b. 末尾连续 4 位相同数字（如 12346666、12348888）
  if (/(\d)\1{3}$/.test(digits)) return 'repeating'
  // 7. 纪念连号（含 5201314 或 1314520）
  if (digits.includes('5201314') || digits.includes('1314520')) return 'auspicious'
  return null
}

/** 检验引力号格式及是否落入 7 类预留靓号池 */
export function inspectSliceId(sliceId: string): SliceIdInspection {
  const normalized = normalizeSliceId(sliceId)
  if (!isValidSliceId(normalized)) {
    return {
      valid: false,
      normalized,
      reserved: false,
      reservedReason: null,
      reservedLabel: null,
    }
  }
  const reason = classifyReservedDigits(normalized.slice(2))
  if (reason === null) {
    return {
      valid: true,
      normalized,
      reserved: false,
      reservedReason: null,
      reservedLabel: null,
    }
  }
  return {
    valid: true,
    normalized,
    reserved: true,
    reservedReason: reason,
    reservedLabel: RESERVED_LABELS[reason],
  }
}

export function isReservedSliceId(sliceId: string): boolean {
  return inspectSliceId(sliceId).reserved
}

function defaultRandomInt(maxExclusive: number): number {
  if (!Number.isInteger(maxExclusive) || maxExclusive <= 0) {
    throw new RangeError('maxExclusive 必须为正整数')
  }
  if (maxExclusive === 1) return 0
  const buf = new Uint32Array(1)
  const limit = Math.floor(0x1_0000_0000 / maxExclusive) * maxExclusive
  while (true) {
    globalThis.crypto.getRandomValues(buf)
    const value = buf[0]!
    if (value < limit) return value % maxExclusive
  }
}

const SLICE_DIGITS_SPACE = 100_000_000
const MAX_RANDOM_ATTEMPTS = 2_000

/**
 * 随机生成唯一且不在预留靓号池中的引力号（XL / GS 等概率二选一 + 8 位数字）。
 */
export function generateRandomSliceId(
  isTaken: (id: string) => boolean,
  randomInt: (maxExclusive: number) => number = defaultRandomInt,
): string {
  for (let attempt = 0; attempt < MAX_RANDOM_ATTEMPTS; attempt += 1) {
    const prefixIdx = randomInt(SLICE_ID_PREFIXES.length)
    const prefix = SLICE_ID_PREFIXES[prefixIdx] ?? 'XL'
    const num = randomInt(SLICE_DIGITS_SPACE)
    if (!Number.isInteger(num) || num < 0 || num >= SLICE_DIGITS_SPACE) continue
    const candidate = `${prefix}${String(num).padStart(8, '0')}`
    if (!isReservedSliceId(candidate) && !isTaken(candidate)) return candidate
  }
  // 极端随机数退化兜底：顺序扫描首个未预留且未占用的引力号
  for (const prefix of SLICE_ID_PREFIXES) {
    for (let num = 1002; num < SLICE_DIGITS_SPACE; num += 1) {
      const candidate = `${prefix}${String(num).padStart(8, '0')}`
      if (!isReservedSliceId(candidate) && !isTaken(candidate)) return candidate
    }
  }
  throw new Error('引力号号段已耗尽')
}
