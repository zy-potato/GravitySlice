/**
 * 视频去位置（DATA.md §28.2）：原地中和「可能带位置的元数据容器」，不转码、不改画面与音频数据，
 * 输出与输入字节数相等（MP4/MOV 的 stco/co64 偏移因此不受影响）。平台无关，只处理 Uint8Array。
 *
 * - ISO BMFF（MP4/MOV）：容器盒子内的 udta、meta、uuid，以及顶层、moov、trak 三层白名单以外的盒子，改成同样大小的 free、载荷填 0；
 *   free/skip/wide 保留类型、载荷填 0；moov 下有 gps 或 cmov 就不处理（unsupported）；
 *   mdia/hdlr 不是 vide、soun 的轨道（GPS 定时元数据、字幕等），先把它在 mdat 里的样本清零，再把整个 trak 中和。
 * - WebM/Matroska：Segment 下的 Tags、Attachments、Chapters 改写成同样总长度的 Void、载荷填 0。
 *
 * 站点副本 sites/functions/media.mjs 与本文件逐行对应（站点函数不 import src/**），改动必须两边同步，
 * 契约测试断言两份对同一组样本给出相同的 findings 与相同的输出字节。
 */

export type VideoContainer = 'isobmff' | 'webm' | 'unknown'

export interface VideoMetaFinding {
  /** 例：'moov/udta'、'moov/trak[1]/udta'、'moov/meta'、'uuid'、'Segment/Tags'；不含任何内容 */
  path: string
  kind: 'udta' | 'meta' | 'uuid' | 'track' | 'other' | 'tags' | 'attachments'
}

export interface VideoMetaScan {
  container: VideoContainer
  findings: VideoMetaFinding[]
}

export type VideoMetaErrorCode = 'unsupported' | 'malformed'

const MESSAGES: Record<VideoMetaErrorCode, string> = {
  unsupported: '不支持这种视频格式，换一个 MP4 试试',
  malformed: '视频文件结构异常，换一个 MP4 试试',
}

export class VideoMetaError extends Error {
  readonly code: VideoMetaErrorCode

  constructor(code: VideoMetaErrorCode) {
    super(MESSAGES[code])
    this.name = 'VideoMetaError'
    this.code = code
  }
}

const MAX_DEPTH = 16
const MAX_ELEMENTS = 100000

const unsupported = (): VideoMetaError => new VideoMetaError('unsupported')
const malformed = (): VideoMetaError => new VideoMetaError('malformed')

interface Reader {
  bytes: Uint8Array
  view: DataView
  count: number
}

function reader(bytes: Uint8Array): Reader {
  return { bytes, view: new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), count: 0 }
}

/** 每解析一个盒子/元素头调用一次；总数超过上限即 malformed */
function tick(r: Reader): void {
  r.count += 1
  if (r.count > MAX_ELEMENTS) throw malformed()
}

function u32(r: Reader, at: number): number {
  return r.view.getUint32(at)
}

/** 64 位无符号整数；超出安全整数范围即 malformed（远大于任何可处理的文件） */
function u64(r: Reader, at: number): number {
  const hi = r.view.getUint32(at)
  if (hi >= 0x200000) throw malformed()
  return hi * 0x100000000 + r.view.getUint32(at + 4)
}

function fourcc(r: Reader, at: number): string {
  return String.fromCharCode(r.bytes[at] ?? 0, r.bytes[at + 1] ?? 0, r.bytes[at + 2] ?? 0, r.bytes[at + 3] ?? 0)
}

// ---------------------------------------------------------------- ISO BMFF

/** 下钻的容器盒子（DATA §28.2 所列，另加 stbl：读样本表要用，里面的 udta/meta/uuid 一并中和） */
const BOX_CONTAINERS = new Set(['moov', 'trak', 'mdia', 'minf', 'stbl', 'edts', 'moof', 'traf', 'mvex'])
/** 一律中和的盒子 */
const BOX_TARGETS = new Set(['udta', 'meta', 'uuid'])
/** 占位盒子：保留类型、载荷清零（旧元数据可能留在里面），不进 findings */
const BOX_PADDING = new Set(['free', 'skip', 'wide'])
/** 白名单兜底（code A-1）：这三层里不在名单内的盒子一律中和，记 kind 'other'；''是顶层 */
const BOX_ALLOWED = new Map([
  ['', new Set(['ftyp', 'styp', 'moov', 'mdat', 'sidx', 'ssix', 'moof', 'mfra', 'prft', 'emsg', 'pdin'])],
  ['moov', new Set(['mvhd', 'trak', 'mvex', 'iods'])],
  ['trak', new Set(['tkhd', 'tref', 'edts', 'mdia', 'trgr', 'load', 'tapt'])],
])
/** moov 下出现即 unsupported：gps 是行车记录仪 GPS 索引（数据在 mdat 里），cmov 是压缩的 moov，中和盒子本身清不掉位置 */
const BOX_REFUSED_IN_MOOV = new Set(['gps ', 'cmov'])
/** path 里带 [序号]（同级同类型中从 1 起）的盒子 */
const BOX_INDEXED = new Set(['trak', 'moof', 'traf'])
/** 能作为 ISO BMFF 文件第一个盒子的类型 */
const BOX_FIRST = new Set(['ftyp', 'styp', 'moov', 'mdat', 'free', 'skip', 'wide', 'pnot', 'uuid', 'sidx', 'moof'])
const AV_HANDLERS = new Set(['vide', 'soun'])
/** 全部轨道 chunk 总数上限与非音视频轨道 chunk 上限（code D-1）；超出即 unsupported */
const CHUNK_BUDGET = 2000000
const NON_AV_CHUNK_MAX = 200000

interface Box {
  type: string
  start: number
  /** 大小头的长度：8，或 64 位大小时 16 */
  headerLen: number
  end: number
  /** 只有容器盒子有 */
  children: Box[] | null
}

function readBoxes(r: Reader, start: number, end: number, depth: number): Box[] {
  if (depth > MAX_DEPTH) throw malformed()
  const boxes: Box[] = []
  let pos = start
  while (pos < end) {
    if (end - pos < 8) throw malformed()
    tick(r)
    const size32 = u32(r, pos)
    const type = fourcc(r, pos + 4)
    let headerLen = 8
    let size: number
    if (size32 === 1) {
      if (end - pos < 16) throw malformed()
      headerLen = 16
      size = u64(r, pos + 8)
    } else if (size32 === 0) {
      // 延伸到文件尾：只允许顶层（顶层的 end 就是文件尾，所以它必然是最后一个）
      if (depth !== 1) throw malformed()
      size = end - pos
    } else {
      size = size32
    }
    if (size < headerLen || size > end - pos) throw malformed()
    const boxEnd = pos + size
    const children = BOX_CONTAINERS.has(type) ? readBoxes(r, pos + headerLen, boxEnd, depth + 1) : null
    boxes.push({ type, start: pos, headerLen, end: boxEnd, children })
    pos = boxEnd
  }
  return boxes
}

const childOf = (box: Box | undefined, type: string): Box | undefined => box?.children?.find((c) => c.type === type)

/** mdia/hdlr 的 handler_type；缺失或太短即 malformed */
function handlerOf(r: Reader, trak: Box): string {
  const hdlr = childOf(childOf(trak, 'mdia'), 'hdlr')
  if (!hdlr) throw malformed()
  const payload = hdlr.start + hdlr.headerLen
  // FullBox 头 4 字节 + pre_defined（QuickTime 的 component type）4 字节，之后是 handler_type
  if (hdlr.end - payload < 12) throw malformed()
  return fourcc(r, payload + 8)
}

interface IsoTrack {
  box: Box
  av: boolean
}

interface IsoAnalysis {
  findings: VideoMetaFinding[]
  targets: Box[]
  padding: Box[]
  tracks: IsoTrack[]
  top: Box[]
}

function walkIso(r: Reader, boxes: Box[], parentType: string, parentPath: string, a: IsoAnalysis): void {
  const allowed = BOX_ALLOWED.get(parentType)
  const seen = new Map<string, number>()
  for (const box of boxes) {
    let label = box.type
    if (BOX_INDEXED.has(box.type)) {
      const n = (seen.get(box.type) ?? 0) + 1
      seen.set(box.type, n)
      label = `${box.type}[${n}]`
    }
    const path = parentPath === '' ? label : `${parentPath}/${label}`
    if (BOX_TARGETS.has(box.type)) {
      a.findings.push({ path, kind: box.type as 'udta' | 'meta' | 'uuid' })
      a.targets.push(box)
      continue
    }
    if (BOX_PADDING.has(box.type)) {
      a.padding.push(box)
      continue
    }
    if (parentType === 'moov' && BOX_REFUSED_IN_MOOV.has(box.type)) throw unsupported()
    if (allowed && !allowed.has(box.type)) {
      a.findings.push({ path, kind: 'other' })
      a.targets.push(box)
      continue
    }
    if (box.type === 'trak') {
      const av = AV_HANDLERS.has(handlerOf(r, box))
      a.tracks.push({ box, av })
      if (!av) {
        // 整条轨道中和，里面的 udta/meta 随之清掉，不再单列
        a.findings.push({ path, kind: 'track' })
        continue
      }
    }
    if (box.children) walkIso(r, box.children, box.type, path, a)
  }
}

function analyzeIso(r: Reader): IsoAnalysis {
  const top = readBoxes(r, 0, r.bytes.length, 1)
  if (top.filter((b) => b.type === 'moov').length !== 1) throw malformed()
  const a: IsoAnalysis = { findings: [], targets: [], padding: [], tracks: [], top }
  walkIso(r, top, '', '', a)
  return a
}

interface Range {
  start: number
  end: number
}

/**
 * 按 stco/co64、stsz/stz2、stsc 逐个算出轨道每个 chunk 的字节区间（同一 chunk 内样本连续）交给 visit，不建数组；
 * 样本表缺失或解析不了即 malformed；budget 是全部轨道共用的 chunk 预算，用完即 unsupported
 */
function forEachChunk(r: Reader, trak: Box, budget: { left: number }, visit: (start: number, end: number) => void): void {
  const stbl = childOf(childOf(childOf(trak, 'mdia'), 'minf'), 'stbl')
  if (!stbl) throw malformed()
  const stsc = childOf(stbl, 'stsc')
  const stsz = childOf(stbl, 'stsz') ?? childOf(stbl, 'stz2')
  const stco = childOf(stbl, 'stco') ?? childOf(stbl, 'co64')
  if (!stsc || !stsz || !stco) throw malformed()

  // 块偏移
  const co64 = stco.type === 'co64'
  const coAt = stco.start + stco.headerLen
  if (stco.end - coAt < 8) throw malformed()
  const chunkCount = u32(r, coAt + 4)
  const coWidth = co64 ? 8 : 4
  if (chunkCount > (stco.end - coAt - 8) / coWidth) throw malformed()
  budget.left -= chunkCount
  if (budget.left < 0) throw unsupported()
  const chunkOffset = (i: number): number => (co64 ? u64(r, coAt + 8 + i * 8) : u32(r, coAt + 8 + i * 4))

  // 样本大小
  const szAt = stsz.start + stsz.headerLen
  if (stsz.end - szAt < 12) throw malformed()
  let fixed = 0
  let sampleCount: number
  let sampleSize: (i: number) => number
  if (stsz.type === 'stsz') {
    fixed = u32(r, szAt + 4)
    sampleCount = u32(r, szAt + 8)
    if (fixed !== 0) {
      sampleSize = () => fixed
    } else {
      if (sampleCount > (stsz.end - szAt - 12) / 4) throw malformed()
      sampleSize = (i) => u32(r, szAt + 12 + i * 4)
    }
  } else {
    const field = r.bytes[szAt + 7] ?? 0
    sampleCount = u32(r, szAt + 8)
    if (field !== 4 && field !== 8 && field !== 16) throw malformed()
    if (Math.ceil((sampleCount * field) / 8) > stsz.end - szAt - 12) throw malformed()
    const base = szAt + 12
    if (field === 16) sampleSize = (i) => r.view.getUint16(base + i * 2)
    else if (field === 8) sampleSize = (i) => r.bytes[base + i] ?? 0
    else sampleSize = (i) => ((r.bytes[base + (i >> 1)] ?? 0) >> (i % 2 === 0 ? 4 : 0)) & 0x0f
  }

  // 样本到块
  const scAt = stsc.start + stsc.headerLen
  if (stsc.end - scAt < 8) throw malformed()
  const entryCount = u32(r, scAt + 4)
  if (entryCount > (stsc.end - scAt - 8) / 12) throw malformed()
  const firstChunk = (e: number): number => u32(r, scAt + 8 + e * 12)
  const perChunk = (e: number): number => u32(r, scAt + 12 + e * 12)
  if (chunkCount > 0 && (entryCount === 0 || firstChunk(0) !== 1)) throw malformed()
  for (let e = 1; e < entryCount; e += 1) {
    if (firstChunk(e) <= firstChunk(e - 1) || firstChunk(e) > chunkCount) throw malformed()
  }

  let sample = 0
  let entry = 0
  for (let c = 1; c <= chunkCount; c += 1) {
    while (entry + 1 < entryCount && firstChunk(entry + 1) <= c) entry += 1
    const n = perChunk(entry)
    if (n > sampleCount - sample) throw malformed()
    let bytes = n * fixed
    if (fixed === 0) {
      for (let i = 0; i < n; i += 1) bytes += sampleSize(sample + i)
    }
    sample += n
    if (bytes > 0) {
      const start = chunkOffset(c - 1)
      visit(start, start + bytes)
    }
  }
  if (sample !== sampleCount) throw malformed()
}

/** 按起点排序并合并相邻/重叠区间 */
function mergeRanges(ranges: Range[]): Range[] {
  const sorted = [...ranges].sort((x, y) => x.start - y.start)
  const merged: Range[] = []
  for (const range of sorted) {
    const last = merged[merged.length - 1]
    if (last && range.start <= last.end) last.end = Math.max(last.end, range.end)
    else merged.push({ start: range.start, end: range.end })
  }
  return merged
}

/** sorted 已按起点排序且互不相交（结束点因此也递增）：二分找第一个 end > start 的区间 */
function firstEndAfter(sorted: Range[], start: number): Range | undefined {
  let lo = 0
  let hi = sorted.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if ((sorted[mid]?.end ?? 0) > start) hi = mid
    else lo = mid + 1
  }
  return sorted[lo]
}

/** [start, end) 是否与 merged 中某个区间相交 */
function overlaps(merged: Range[], start: number, end: number): boolean {
  const hit = firstEndAfter(merged, start)
  return hit !== undefined && hit.start < end
}

/** 非空的 [start, end) 是否整个落在 sorted 的某一个区间里（code D-2：二分，不线性扫描） */
function within(sorted: Range[], start: number, end: number): boolean {
  const hit = firstEndAfter(sorted, start)
  return hit !== undefined && start >= hit.start && end <= hit.end
}

/** 中和：类型改 free，大小头之后全部填 0，大小不变 */
function neutralizeBox(out: Uint8Array, box: Box): void {
  out[box.start + 4] = 0x66 // f
  out[box.start + 5] = 0x72 // r
  out[box.start + 6] = 0x65 // e
  out[box.start + 7] = 0x65 // e
  out.fill(0, box.start + box.headerLen, box.end)
}

function stripIso(out: Uint8Array, a: IsoAnalysis, r: Reader): void {
  const nonAv = a.tracks.filter((t) => !t.av)
  if (nonAv.length > 0) {
    // 分片文件的样本在 moof/traf/trun 里，本实现不算这些区间
    if (a.top.some((b) => b.type === 'moof')) throw unsupported()
    // 顶层盒子按文件顺序排列、互不相交，mdat 载荷区间因此已经有序
    const mdats = a.top.filter((b) => b.type === 'mdat').map((b) => ({ start: b.start + b.headerLen, end: b.end }))
    const budget = { left: CHUNK_BUDGET }
    // 只给非音视频轨道建区间数组；音视频轨道的 chunk 逐个现算、二分查重叠（code D-1：内存只随非音视频 chunk 数增长）
    const clear: Range[] = []
    for (const track of nonAv) {
      forEachChunk(r, track.box, budget, (start, end) => {
        if (clear.length >= NON_AV_CHUNK_MAX) throw unsupported()
        if (!within(mdats, start, end)) throw malformed()
        clear.push({ start, end })
      })
    }
    const merged = mergeRanges(clear)
    for (const track of a.tracks) {
      if (!track.av) continue
      forEachChunk(r, track.box, budget, (start, end) => {
        if (overlaps(merged, start, end)) throw malformed()
      })
    }
    for (const range of merged) out.fill(0, range.start, range.end)
    for (const track of nonAv) neutralizeBox(out, track.box)
  }
  for (const box of a.targets) neutralizeBox(out, box)
  for (const box of a.padding) out.fill(0, box.start + box.headerLen, box.end)
}

// ---------------------------------------------------------------- WebM / Matroska（EBML）

const EBML_HEADER = 0x1a45dfa3
const SEGMENT = 0x18538067
const CLUSTER = 0x1f43b675
const TAGS = 0x1254c367
const ATTACHMENTS = 0x1941a469
const CHAPTERS = 0x1043a770
const VOID = 0xec
/** Segment 的直接子元素（未知大小的 Cluster 走到这些 ID 即结束） */
const SEGMENT_CHILDREN = new Set([0x114d9b74, 0x1549a966, 0x1654ae6b, 0x1c53bb6b, CHAPTERS, TAGS, ATTACHMENTS, CLUSTER])
/** 改写成 Void 的 Segment 子元素（Chapters 不影响播放，按 code A-3 一并清掉） */
const WEBM_TARGETS = new Map<number, VideoMetaFinding>([
  [TAGS, { path: 'Segment/Tags', kind: 'tags' }],
  [ATTACHMENTS, { path: 'Segment/Attachments', kind: 'attachments' }],
  [CHAPTERS, { path: 'Segment/Chapters', kind: 'other' }],
])
/** Cluster 的直接子元素（含全局的 Void 与 CRC-32） */
const CLUSTER_CHILDREN = new Set([0xe7, 0x5854, 0xa7, 0xab, 0xa3, 0xa0, 0xaf, VOID, 0xbf])

interface Element {
  id: number
  start: number
  dataStart: number
  /** null：未知大小 */
  end: number | null
}

function vintLength(first: number, max: number): number {
  for (let len = 1; len <= max; len += 1) {
    if (first & (0x80 >> (len - 1))) return len
  }
  throw malformed()
}

function readId(r: Reader, pos: number, limit: number): { id: number; len: number } {
  if (pos >= limit) throw malformed()
  const len = vintLength(r.bytes[pos] ?? 0, 4)
  if (pos + len > limit) throw malformed()
  let id = 0
  for (let i = 0; i < len; i += 1) id = id * 256 + (r.bytes[pos + i] ?? 0)
  return { id, len }
}

function readElement(r: Reader, pos: number, limit: number): Element {
  tick(r)
  const { id, len: idLen } = readId(r, pos, limit)
  const sizeAt = pos + idLen
  if (sizeAt >= limit) throw malformed()
  const first = r.bytes[sizeAt] ?? 0
  const len = vintLength(first, 8)
  if (sizeAt + len > limit) throw malformed()
  let value = first & (0xff >> len)
  let allOnes = value === 0xff >> len
  for (let i = 1; i < len; i += 1) {
    const b = r.bytes[sizeAt + i] ?? 0
    if (b !== 0xff) allOnes = false
    value = value * 256 + b
  }
  const dataStart = sizeAt + len
  if (allOnes) return { id, start: pos, dataStart, end: null }
  if (value > limit - dataStart) throw malformed()
  return { id, start: pos, dataStart, end: dataStart + value }
}

/** 未知大小的 Cluster：逐个走子元素，遇到 Segment 级或顶层 ID 即结束；走不通即 unsupported。返回结束位置 */
function walkOpenCluster(r: Reader, from: number, limit: number): number {
  let pos = from
  while (pos < limit) {
    const { id } = readId(r, pos, limit)
    if (!CLUSTER_CHILDREN.has(id)) {
      if (SEGMENT_CHILDREN.has(id) || id === EBML_HEADER || id === SEGMENT) return pos
      throw unsupported()
    }
    const child = readElement(r, pos, limit)
    if (child.end === null) throw unsupported()
    pos = child.end
  }
  return pos
}

/** 返回 Segment 的结束位置 */
function walkSegment(r: Reader, segment: Element, targets: Element[], findings: VideoMetaFinding[]): number {
  const open = segment.end === null
  const limit = segment.end ?? r.bytes.length
  let pos = segment.dataStart
  while (pos < limit) {
    if (open) {
      const { id } = readId(r, pos, limit)
      if (id === EBML_HEADER || id === SEGMENT) return pos
    }
    const child = readElement(r, pos, limit)
    const finding = WEBM_TARGETS.get(child.id)
    if (finding) {
      if (child.end === null) throw unsupported()
      findings.push({ ...finding })
      targets.push(child)
      pos = child.end
    } else if (child.end === null) {
      if (child.id !== CLUSTER) throw unsupported()
      pos = walkOpenCluster(r, child.dataStart, limit)
    } else {
      pos = child.end
    }
  }
  return limit
}

function analyzeWebm(r: Reader): { findings: VideoMetaFinding[]; targets: Element[] } {
  const findings: VideoMetaFinding[] = []
  const targets: Element[] = []
  const length = r.bytes.length
  const header = readElement(r, 0, length)
  if (header.end === null) throw malformed()
  let pos = header.end
  while (pos < length) {
    const el = readElement(r, pos, length)
    if (el.id === SEGMENT) pos = walkSegment(r, el, targets, findings)
    else if (el.end === null) throw unsupported()
    else pos = el.end
  }
  return { findings, targets }
}

/** 改写成同样总长度的 Void：ID 1 字节 + 大小（≥9 字节时用 8 字节大小，否则补满且载荷为 0）+ 载荷全 0 */
function voidElement(out: Uint8Array, el: Element): void {
  const end = el.end ?? el.start
  const total = end - el.start
  const sizeLen = total >= 9 ? 8 : total - 1
  let payload = total - 1 - sizeLen
  out.fill(0, el.start, end)
  out[el.start] = VOID
  for (let i = sizeLen; i >= 1; i -= 1) {
    out[el.start + i] = payload % 256
    payload = Math.floor(payload / 256)
  }
  out[el.start + 1] = (out[el.start + 1] ?? 0) | (0x80 >> (sizeLen - 1))
}

// ---------------------------------------------------------------- 对外接口

function detect(bytes: Uint8Array): VideoContainer {
  if (bytes.length >= 4 && bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) return 'webm'
  if (bytes.length >= 8) {
    const type = String.fromCharCode(bytes[4] ?? 0, bytes[5] ?? 0, bytes[6] ?? 0, bytes[7] ?? 0)
    if (BOX_FIRST.has(type)) return 'isobmff'
  }
  return 'unknown'
}

/** 解析结构、列出可能带位置的元数据容器（只给路径与类别）；解析不了抛 VideoMetaError */
export function scanVideoMetadata(bytes: Uint8Array): VideoMetaScan {
  const container = detect(bytes)
  if (container === 'webm') return { container, findings: analyzeWebm(reader(bytes)).findings }
  if (container === 'isobmff') return { container, findings: analyzeIso(reader(bytes)).findings }
  throw unsupported()
}

/** 返回去位置后的新数组（与入参等长，入参不变）与清掉的容器；任何错误都抛 VideoMetaError，调用方不得退回原样上传 */
export function stripVideoLocation(bytes: Uint8Array): { bytes: Uint8Array; removed: VideoMetaFinding[] } {
  const container = detect(bytes)
  // 不用 slice：Node 的 Buffer.slice 返回的是视图，改它会改到入参
  const out = new Uint8Array(bytes)
  let removed: VideoMetaFinding[]
  if (container === 'webm') {
    const a = analyzeWebm(reader(bytes))
    for (const el of a.targets) voidElement(out, el)
    removed = a.findings
  } else if (container === 'isobmff') {
    const r = reader(bytes)
    const a = analyzeIso(r)
    stripIso(out, a, r)
    removed = a.findings
  } else {
    throw unsupported()
  }
  // 自检：结果再扫一遍，还有就当没清干净
  if (out.length !== bytes.length || scanVideoMetadata(out).findings.length > 0) throw malformed()
  return { bytes: out, removed }
}
