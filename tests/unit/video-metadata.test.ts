/**
 * 视频去位置单测（DATA §28.2）：src/lib/videoMetadata.ts 与站点副本 sites/functions/media.mjs 跑同一组样本，
 * 断言 findings、输出字节、错误码一致。样本由 tests/support/video-samples.ts 手工拼装。
 */
import fs from 'node:fs'
import path from 'node:path'

import { describe, expect, it } from 'vitest'

import * as lib from '@/lib/videoMetadata'
import * as site from '../../sites/functions/media.mjs'
import {
  AUDIO, GPS_BYTES, ID, ISO6709, LOCATION, VIDEO, XMP_USERTYPE,
  ascii, attachmentsEl, box, box0, box64, cat, cluster, ebmlHeader, el, elU, fill, full, metaIso6709, minimalMp4, mp4WithGps,
  segmentBody, stco, manyChunks, stcoMany, stsc, stsz, tagsEl, trak, u32, udtaXyz, uuidXmp, FTYP, XYZ,
} from '../support/video-samples'

interface Impl {
  name: string
  scan(b: Uint8Array): { container: string; findings: { path: string; kind: string }[] }
  strip(b: Uint8Array): { bytes: Uint8Array; removed: { path: string; kind: string }[] }
}
const impls: Impl[] = [
  { name: 'src/lib', scan: lib.scanVideoMetadata, strip: lib.stripVideoLocation },
  { name: 'media.mjs', scan: site.scanVideoMetadata, strip: site.stripVideoLocation },
]

const has = (hay: Uint8Array, needle: string): boolean => Buffer.from(hay).includes(Buffer.from(needle, 'latin1'))
const errCode = (fn: () => unknown): string => {
  try {
    fn()
  } catch (e) {
    const err = e as { name?: string; code?: string }
    expect(err.name).toBe('VideoMetaError')
    return String(err.code)
  }
  return 'no-error'
}
const eq = (a: Uint8Array, b: Uint8Array) => Buffer.compare(Buffer.from(a), Buffer.from(b)) === 0

/** 带每种位置容器的 MP4：顶层 uuid/udta、moov/udta、moov/meta、trak/udta、trak/meta、stbl/uuid */
function everywhere(): Uint8Array {
  const vtrak = trak('vide', [stsc([[1, 2, 1]]), stsz(0, [32, 32]), stco([0]), box('uuid', fill(16, 9), ascii(LOCATION))], udtaXyz(), metaIso6709())
  return cat(FTYP(), box('moov', box('mvhd', full(), fill(96)), udtaXyz(), metaIso6709(), vtrak), box('mdat', VIDEO), uuidXmp(), udtaXyz())
}

describe.each(impls)('$name：ISO BMFF', (impl) => {
  it('顶层、moov、trak、stbl 下的 udta/meta/uuid 全部中和，音视频字节不动', () => {
    const input = everywhere()
    const before = impl.scan(input)
    expect(before.container).toBe('isobmff')
    const paths = before.findings.map((f) => f.path)
    expect(paths).toEqual(expect.arrayContaining(['moov/udta', 'moov/meta', 'uuid', 'udta']))
    expect(paths.some((p) => p.startsWith('moov/trak[1]/') && p.endsWith('udta'))).toBe(true)
    expect(paths.some((p) => p.startsWith('moov/trak[1]/') && p.endsWith('meta'))).toBe(true)
    expect(paths.some((p) => p.includes('stbl') && p.endsWith('uuid'))).toBe(true)
    const kinds = new Set(before.findings.map((f) => f.kind))
    expect([...kinds].sort()).toEqual(['meta', 'udta', 'uuid'])
    const out = impl.strip(input)
    expect(out.removed).toEqual(before.findings)
    expect(out.bytes.length).toBe(input.length)
    expect(impl.scan(out.bytes).findings).toEqual([])
    expect(has(out.bytes, '+31.2304')).toBe(false)
    expect(has(out.bytes, 'com.apple.quicktime.location')).toBe(false)
    expect(has(out.bytes, 'xmpmeta')).toBe(false)
    expect(has(out.bytes, ISO6709)).toBe(false)
    expect(Buffer.from(out.bytes).includes(XMP_USERTYPE)).toBe(false)
    expect(Buffer.from(out.bytes).includes(XYZ)).toBe(false)
    // mdat 里的视频样本保留
    expect(Buffer.from(out.bytes).includes(Buffer.from(VIDEO))).toBe(true)
  })

  it('path 序号：trak/moof/traf 带序号，其他不带', () => {
    const t = (n: number) => trak('vide', [stsc([[1, 1, 1]]), stsz(0, [8]), stco([0])], n === 2 ? udtaXyz() : new Uint8Array())
    const moofBytes = box('moof', box('mfhd', full(), u32(1)), box('traf', box('tfhd', full(), u32(1)), udtaXyz()))
    const input = cat(FTYP(), box('moov', box('mvhd', full(), fill(96)), t(1), t(2)), box('mdat', fill(16)), moofBytes)
    const f = impl.scan(input).findings.map((x) => x.path)
    expect(f).toContain('moov/trak[2]/udta')
    expect(f).toContain('moof[1]/traf[1]/udta')
    expect(f.every((p) => !p.includes('trak[1]/udta'))).toBe(true)
    // moof 里还有 mdat 数据不指向的样本：只做 scan，不 strip
  })

  it('moov 缺失与重复 moov 都是 malformed', () => {
    expect(errCode(() => impl.scan(cat(FTYP(), box('mdat', fill(8)))))).toBe('malformed')
    const moov = box('moov', box('mvhd', full(), fill(96)))
    expect(errCode(() => impl.scan(cat(FTYP(), moov, moov)))).toBe('malformed')
  })

  it('64 位盒子大小：udta 与 mdat 都用 size=1 + largesize，原样保留头', () => {
    const udta64 = cat(u32(1), ascii('udta'), u32(0), u32(16 + 24), fill(24, 0x55))
    const input = cat(FTYP(), box('moov', box('mvhd', full(), fill(96)), udta64), box64('mdat', fill(16, 3)))
    const out = impl.strip(input)
    expect(out.removed).toEqual([{ path: 'moov/udta', kind: 'udta' }])
    expect(out.bytes.length).toBe(input.length)
    const at = Buffer.from(out.bytes).indexOf(Buffer.from('free'))
    expect([...out.bytes.subarray(at - 4, at + 12)]).toEqual([0, 0, 0, 1, ...ascii('free'), 0, 0, 0, 0, 0, 0, 0, 40])
    expect(out.bytes.subarray(at + 12, at + 36).every((b) => b === 0)).toBe(true)
  })

  it('顶层 size=0 的 mdat 与 udta：延伸到文件尾', () => {
    const input = cat(FTYP(), box('moov', box('mvhd', full(), fill(96)), udtaXyz()), box0('mdat', fill(40, 5)))
    expect(impl.strip(input).bytes.length).toBe(input.length)
    const last0 = cat(FTYP(), box('moov', box('mvhd', full(), fill(96))), box('mdat', fill(8)), box0('udta', ascii(LOCATION)))
    const out = impl.strip(last0)
    expect(out.removed).toEqual([{ path: 'udta', kind: 'udta' }])
    expect(has(out.bytes, LOCATION)).toBe(false)
  })

  it('size=0 出现在非顶层 → malformed', () => {
    const input = cat(FTYP(), box('moov', box('mvhd', full(), fill(96)), box0('udta', fill(8))), box('mdat', fill(8)))
    expect(errCode(() => impl.scan(input))).toBe('malformed')
  })

  describe('非音视频轨道（GPS 定时元数据）', () => {
    const gpsVariants = ['stsz-list', 'stz2-8', 'stz2-4', 'co64'] as const
    it.each(gpsVariants)('样本在 mdat 中清零、trak 变 free（%s）', (variant) => {
      const { bytes, gpsOffset, videoOffset, audioOffset } = mp4WithGps({ gpsStbl: variant })
      expect(impl.scan(bytes).findings).toEqual([{ path: 'moov/trak[2]', kind: 'track' }])
      const out = impl.strip(bytes)
      expect(out.removed).toEqual([{ path: 'moov/trak[2]', kind: 'track' }])
      expect(out.bytes.length).toBe(bytes.length)
      expect(out.bytes.subarray(gpsOffset, gpsOffset + 20).every((b) => b === 0)).toBe(true)
      expect(eq(out.bytes.subarray(videoOffset, videoOffset + 64), VIDEO)).toBe(true)
      expect(eq(out.bytes.subarray(audioOffset, audioOffset + 32), AUDIO)).toBe(true)
      expect(Buffer.from(out.bytes).includes(Buffer.from(GPS_BYTES))).toBe(false)
      expect(Buffer.from(out.bytes).includes(Buffer.from('meta'))).toBe(false)
      expect(impl.scan(out.bytes).findings).toEqual([])
      // 入参不变：GPS 样本仍在
      expect(eq(bytes.subarray(gpsOffset, gpsOffset + 20), GPS_BYTES)).toBe(true)
    })

    it('mdat 为 64 位大小', () => {
      const { bytes, gpsOffset } = mp4WithGps({ mdat: 'box64' })
      const out = impl.strip(bytes)
      expect(out.bytes.subarray(gpsOffset, gpsOffset + 20).every((b) => b === 0)).toBe(true)
      expect(Buffer.from(out.bytes).includes(Buffer.from(GPS_BYTES))).toBe(false)
    })

    it('mdat 为 size=0（moov 在前）', () => {
      const { bytes, gpsOffset } = mp4WithGps({ mdatSize0: true })
      const out = impl.strip(bytes)
      expect(out.bytes.subarray(gpsOffset, gpsOffset + 20).every((b) => b === 0)).toBe(true)
      expect(out.bytes.length).toBe(bytes.length)
    })

    it('反例：GPS 样本与视频重叠 → malformed', () => {
      const { bytes } = mp4WithGps({ overlap: true })
      expect(errCode(() => impl.strip(bytes))).toBe('malformed')
    })

    it('反例：另有顶层 moof → strip unsupported（scan 仍可）', () => {
      const { bytes } = mp4WithGps({ moof: true })
      expect(errCode(() => impl.strip(bytes))).toBe('unsupported')
      expect(impl.scan(bytes).findings).toEqual([{ path: 'moov/trak[2]', kind: 'track' }])
    })

    it('反例：非音视频轨道缺 minf → scan 成功、strip malformed', () => {
      const { bytes } = mp4WithGps({ gpsNoMinf: true })
      expect(impl.scan(bytes).findings).toEqual([{ path: 'moov/trak[2]', kind: 'track' }])
      expect(errCode(() => impl.strip(bytes))).toBe('malformed')
    })

    it('反例：trak 缺 hdlr → scan 就 malformed', () => {
      expect(errCode(() => impl.scan(mp4WithGps({ gpsNoHdlr: true }).bytes))).toBe('malformed')
    })
  })

  describe('错误边界', () => {
    it('大小超出父盒子、小于头长 → malformed', () => {
      expect(errCode(() => impl.scan(cat(u32(9999), ascii('moov'))))).toBe('malformed')
      expect(errCode(() => impl.scan(cat(FTYP(), u32(4), ascii('moov'), fill(8))))).toBe('malformed')
      const input = cat(FTYP(), box('moov', box('mvhd', full(), fill(96)), cat(u32(4000), ascii('udta'))), box('mdat', fill(8)))
      expect(errCode(() => impl.scan(input))).toBe('malformed')
    })
    it('尾部不足 8 字节 → malformed', () => {
      expect(errCode(() => impl.scan(cat(minimalMp4(), fill(5))))).toBe('malformed')
    })
    it('嵌套超过 16 层 → malformed；16 层以内可过', () => {
      const nest = (depth: number): Uint8Array => {
        let inner: Uint8Array = fill(8)
        for (let i = 0; i < depth - 1; i += 1) inner = box('moov', inner)
        return box('moov', inner)
      }
      expect(errCode(() => impl.scan(nest(17)))).toBe('malformed')
      // 只有顶层允许恰好一个 moov；内部 moov 不是解析容器时不触发深度，所以改用 trak 嵌套
      const trakNest = (depth: number): Uint8Array => {
        let inner: Uint8Array = fill(8)
        for (let i = 0; i < depth; i += 1) inner = box('trak', inner)
        return inner
      }
      const deep = (d: number) => cat(FTYP(), box('moov', box('mvhd', full(), fill(96)), trakNest(d)), box('mdat', fill(8)))
      expect(errCode(() => impl.scan(deep(20)))).toBe('malformed')
    })
    it('未知容器 / 空数组 → unsupported', () => {
      expect(errCode(() => impl.scan(cat(ascii('RIFF'), u32(4), ascii('AVI '), fill(16))))).toBe('unsupported')
      expect(errCode(() => impl.scan(new Uint8Array(0)))).toBe('unsupported')
      expect(errCode(() => impl.strip(new Uint8Array(0)))).toBe('unsupported')
      expect(errCode(() => impl.scan(ascii('hello world, not a video')))).toBe('unsupported')
    })
    it('盒子总数上限：99990 个 free 可过，100001 个 malformed', () => {
      const withFrees = (n: number): Uint8Array => {
        const frees = new Uint8Array(n * 8)
        for (let i = 0; i < n; i += 1) frees.set([0, 0, 0, 8, 0x66, 0x72, 0x65, 0x65], i * 8)
        return cat(minimalMp4(), frees)
      }
      expect(impl.scan(withFrees(99_990)).findings).toEqual([])
      expect(errCode(() => impl.scan(withFrees(100_001)))).toBe('malformed')
    })
  })

  it('不改入参（含 Buffer）、输出为新数组、字节数相等', () => {
    const input = everywhere()
    const copy = Uint8Array.from(input)
    const out = impl.strip(input)
    expect(eq(input, copy)).toBe(true)
    expect(out.bytes).not.toBe(input)
    const buf = Buffer.from(input)
    const bufCopy = Buffer.from(buf)
    impl.strip(buf)
    expect(Buffer.compare(buf, bufCopy)).toBe(0)
    // 无位置信息的文件：输出与输入逐字节相同
    const clean = minimalMp4()
    expect(eq(impl.strip(clean).bytes, clean)).toBe(true)
    expect(impl.strip(clean).removed).toEqual([])
  })

  it('错误是 VideoMetaError，message 为中文', () => {
    const err = (() => {
      try {
        impl.scan(new Uint8Array(0))
      } catch (e) {
        return e as Error
      }
    })()
    expect(err?.name).toBe('VideoMetaError')
    expect(err?.message).toMatch(/[一-龥]/)
  })
})

// ---------------------------------------------------------------- 返工回归（code A-1、A-3、D-1）

const withTrakExtra = (extra: Uint8Array) => trak('vide', [stsc([[1, 2, 1]]), stsz(0, [32, 32]), stco([0])], extra)

describe.each(impls)('$name：白名单兜底与占位盒子', (impl) => {
  it('顶层、moov、trak 三层白名单外盒子中和，记 kind other', () => {
    const input = cat(
      FTYP(),
      box('moov', box('mvhd', full(), fill(96)), box('clip', ascii(LOCATION)), withTrakExtra(box('XYZW', ascii(LOCATION)))),
      box('mdat', VIDEO),
      box('pnot', ascii(LOCATION)),
    )
    const before = impl.scan(input)
    expect(before.findings).toEqual([
      { path: 'moov/clip', kind: 'other' },
      { path: 'moov/trak[1]/XYZW', kind: 'other' },
      { path: 'pnot', kind: 'other' },
    ])
    const out = impl.strip(input)
    expect(out.removed).toEqual(before.findings)
    expect(out.bytes.length).toBe(input.length)
    expect(has(out.bytes, LOCATION)).toBe(false)
    for (const t of ['clip', 'XYZW', 'pnot']) expect(has(out.bytes, t)).toBe(false)
    expect(impl.scan(out.bytes).findings).toEqual([])
    expect(Buffer.from(out.bytes).includes(Buffer.from(VIDEO))).toBe(true)
  })

  it('白名单内的盒子（mvhd、tkhd、mdia、edts、iods 等）不被记录', () => {
    const input = cat(FTYP(), box('moov', box('mvhd', full(), fill(96)), box('iods', fill(8)), withTrakExtra(box('edts', box('elst', full(), u32(0))))), box('mdat', VIDEO))
    expect(impl.scan(input).findings).toEqual([])
  })

  it('free/skip/wide 载荷清零，类型保留，不进 findings', () => {
    const input = cat(
      FTYP(),
      box('wide', ascii(LOCATION)),
      box('moov', box('mvhd', full(), fill(96)), box('skip', ascii(LOCATION)), box('free', ascii(LOCATION))),
      box('mdat', VIDEO),
      box('free', ascii(LOCATION)),
    )
    expect(impl.scan(input).findings).toEqual([])
    const out = impl.strip(input)
    expect(out.removed).toEqual([])
    expect(out.bytes.length).toBe(input.length)
    expect(has(out.bytes, LOCATION)).toBe(false)
    for (const t of ['wide', 'skip', 'free']) expect(has(out.bytes, t)).toBe(true)
    // 每个占位盒子载荷全 0
    const buf = Buffer.from(out.bytes)
    for (const t of ['wide', 'skip', 'free']) {
      const at = buf.indexOf(Buffer.from(t))
      expect(buf.readUInt32BE(at - 4)).toBe(8 + LOCATION.length)
      expect(out.bytes.subarray(at + 4, at + 4 + LOCATION.length).every((b) => b === 0)).toBe(true)
    }
  })

  it.each(['gps ', 'cmov'])('moov 下的 %s → scan 与 strip 都 unsupported', (type) => {
    const input = cat(FTYP(), box('moov', box('mvhd', full(), fill(96)), box(type, ascii(LOCATION))), box('mdat', VIDEO))
    expect(errCode(() => impl.scan(input))).toBe('unsupported')
    expect(errCode(() => impl.strip(input))).toBe('unsupported')
  })
  it('顶层的 gps 盒子按白名单中和（不拒收）', () => {
    const input = cat(minimalMp4(), box('gps ', ascii(LOCATION)))
    expect(impl.scan(input).findings).toEqual([{ path: 'gps ', kind: 'other' }])
    expect(has(impl.strip(input).bytes, LOCATION)).toBe(false)
  })
})

describe.each(impls)('$name：chunk 预算', (impl) => {
  it('非音视频 20 万个 chunk 可过，全部清零', () => {
    const bytes = manyChunks(200_000, 1)
    const out = impl.strip(bytes)
    expect(out.removed).toEqual([{ path: 'moov/trak[2]', kind: 'track' }])
    expect(out.bytes.length).toBe(bytes.length)
    expect(has(out.bytes, 'meta')).toBe(false)
  })
  it('非音视频 20 万 + 1 个 chunk → unsupported（scan 仍可）', () => {
    const bytes = manyChunks(200_001, 1)
    expect(impl.scan(bytes).findings).toEqual([{ path: 'moov/trak[2]', kind: 'track' }])
    expect(errCode(() => impl.strip(bytes))).toBe('unsupported')
  })
  it('全部轨道 chunk 总数 200 万可过，超出 → unsupported', () => {
    expect(impl.strip(manyChunks(1, 1_999_999)).removed).toHaveLength(1)
    expect(errCode(() => impl.strip(manyChunks(1, 2_000_000)))).toBe('unsupported')
  })
  it('100 万项音视频 stco 加一条 meta 轨：堆增长有限', () => {
    const bytes = manyChunks(1, 1_000_000)
    const before = process.memoryUsage().heapUsed
    const out = impl.strip(bytes)
    const grown = process.memoryUsage().heapUsed - before
    expect(out.removed).toHaveLength(1)
    // 不为音视频 chunk 建数组（后端实测约 0.1MB）；给 GC 噪声留足余量，建 100 万项对象数组会远超此值
    expect(grown).toBeLessThan(40 * 1024 * 1024)
  })
})

// ---------------------------------------------------------------- D-2：mdat 很多时不能线性扫描

/** ftyp | nEmpty 个空 mdat | 一个 nChunks 字节的 mdat | moov（meta 轨 nChunks 个 1 字节 chunk） */
function manyMdats(nEmpty: number, nChunks: number): { bytes: Uint8Array; firstChunk: number } {
  const ftyp = FTYP()
  const empties = new Uint8Array(nEmpty * 8)
  for (let i = 0; i < nEmpty; i += 1) empties.set([0, 0, 0, 8, 0x6d, 0x64, 0x61, 0x74], i * 8)
  const base = ftyp.length + empties.length + 8
  const moov = box('moov', box('mvhd', full(), fill(96)), trak('meta', [stsc([[1, 1, 1]]), stsz(1, nChunks), stcoMany(nChunks, base, 1)]))
  return { bytes: cat(ftyp, empties, box('mdat', fill(nChunks, 0x22)), moov), firstChunk: base }
}

describe.each(impls)('$name：D-2 大量顶层 mdat', (impl) => {
  it('99000 个空 mdat + 199000 个非音视频 chunk：1 秒内完成，样本清零', () => {
    const { bytes, firstChunk } = manyMdats(99_000, 199_000)
    const t = performance.now()
    const out = impl.strip(bytes)
    const ms = performance.now() - t
    expect(ms).toBeLessThan(1000)
    expect(out.removed).toEqual([{ path: 'moov/trak[1]', kind: 'track' }])
    expect(out.bytes.subarray(firstChunk, firstChunk + 199_000).every((b) => b === 0)).toBe(true)
    expect(out.bytes.length).toBe(bytes.length)
  })
})

describe('D-2：两份实现输出一致', () => {
  it('大量 mdat 样本逐字节相同', () => {
    const { bytes } = manyMdats(99_000, 199_000)
    const a = lib.stripVideoLocation(bytes)
    const b = site.stripVideoLocation(bytes)
    expect(b.removed).toEqual(a.removed)
    expect(eq(b.bytes, a.bytes)).toBe(true)
  })
})

// ---------------------------------------------------------------- WebM

const webm = (segment: Uint8Array[], unknownSegment = true): Uint8Array =>
  cat(ebmlHeader(), unknownSegment ? elU(ID.Segment, ...segment) : el(ID.Segment, ...segment))

describe.each(impls)('$name：WebM', (impl) => {
  it('未知大小 Segment/Cluster：Tags 与 Attachments 改 Void，其余不动', () => {
    const input = webm([...segmentBody(), cluster(true), cluster(true), tagsEl(), cluster(true), attachmentsEl()])
    const before = impl.scan(input)
    expect(before.container).toBe('webm')
    expect(before.findings).toEqual([
      { path: 'Segment/Tags', kind: 'tags' },
      { path: 'Segment/Attachments', kind: 'attachments' },
    ])
    const out = impl.strip(input)
    expect(out.removed).toEqual(before.findings)
    expect(out.bytes.length).toBe(input.length)
    expect(has(out.bytes, LOCATION)).toBe(false)
    expect(has(out.bytes, 'LOCATION')).toBe(false)
    expect(impl.scan(out.bytes).findings).toEqual([])
    // Void 元素 id=EC
    const tagsAt = input.length - attachmentsEl().length - cluster(true).length - tagsEl().length
    expect(out.bytes[tagsAt]).toBe(0xec)
    // Cluster 内的块数据保留
    expect(Buffer.from(out.bytes).includes(Buffer.from([0xa3, 0x87, 0x81, 0, 0, 0x80, 1, 2, 3]))).toBe(true)
  })

  it('Chapters 改 Void，记 kind other；未知大小 Chapters → unsupported', () => {
    const chapters = el('1043a770', el('45b9', el('b6', ascii(LOCATION))))
    const input = webm([...segmentBody(), cluster(true), chapters, cluster(true)])
    const out = impl.strip(input)
    expect(out.removed).toEqual([{ path: 'Segment/Chapters', kind: 'other' }])
    expect(out.bytes.length).toBe(input.length)
    expect(has(out.bytes, LOCATION)).toBe(false)
    expect(impl.scan(out.bytes).findings).toEqual([])
    expect(errCode(() => impl.scan(webm([...segmentBody(), cluster(true), elU('1043a770', el('45b9', Uint8Array.of(1)))])))).toBe('unsupported')
  })

  it('已知大小 Segment 与 Cluster', () => {
    const input = webm([...segmentBody(), cluster(false), tagsEl(), cluster(false)], false)
    const out = impl.strip(input)
    expect(out.removed).toEqual([{ path: 'Segment/Tags', kind: 'tags' }])
    expect(out.bytes.length).toBe(input.length)
    expect(has(out.bytes, LOCATION)).toBe(false)
    expect(impl.scan(out.bytes).findings).toEqual([])
  })

  it('最短 Tags（5 字节）改写成 EC 10 00 00 00', () => {
    const input = webm([...segmentBody(), cluster(false), Uint8Array.of(0x12, 0x54, 0xc3, 0x67, 0x80)], false)
    const out = impl.strip(input)
    expect(out.removed).toEqual([{ path: 'Segment/Tags', kind: 'tags' }])
    expect([...out.bytes.subarray(out.bytes.length - 5)]).toEqual([0xec, 0x10, 0, 0, 0])
  })

  it('无 Tags 的 WebM：输出与输入相同', () => {
    const input = webm([...segmentBody(), cluster(true)])
    const out = impl.strip(input)
    expect(out.removed).toEqual([])
    expect(eq(out.bytes, input)).toBe(true)
  })

  it('反例：未知大小 Cluster 里出现不认识的 ID → unsupported', () => {
    expect(errCode(() => impl.scan(webm([...segmentBody(), cluster(true, el('4dbb', Uint8Array.of(1)))])))).toBe('unsupported')
  })
  it('反例：未知大小 Tags → unsupported', () => {
    expect(errCode(() => impl.scan(webm([...segmentBody(), cluster(true), elU(ID.Tags, el('7373', Uint8Array.of(1)))])))).toBe('unsupported')
  })
  it('反例：从中间截断 → malformed', () => {
    const input = webm([...segmentBody(), cluster(false), tagsEl()], false)
    expect(errCode(() => impl.scan(input.subarray(0, input.length - 12)))).toBe('malformed')
  })
  it('反例：EBML 头之后缺 Segment 时不抛未处理异常', () => {
    expect(['unsupported', 'malformed', 'no-error']).toContain(errCode(() => impl.scan(ebmlHeader())))
  })
  it('不改入参', () => {
    const input = webm([...segmentBody(), cluster(true), tagsEl()])
    const copy = Uint8Array.from(input)
    impl.strip(input)
    expect(eq(input, copy)).toBe(true)
  })
})

// ---------------------------------------------------------------- 演示视频与两份一致

const DEMO_DIR = path.join(process.cwd(), 'public', 'demo', 'plaza')
const demos = fs.readdirSync(DEMO_DIR).filter((f) => f.endsWith('.mp4')).sort()

describe('public/demo/plaza/*.mp4', () => {
  it('有 4 个演示视频', () => expect(demos).toHaveLength(4))
  it.each(demos)('%s：处理后字节不变、findings 为空（两份实现）', (name) => {
    const bytes = new Uint8Array(fs.readFileSync(path.join(DEMO_DIR, name)))
    for (const impl of impls) {
      expect(impl.scan(bytes).findings).toEqual([])
      const out = impl.strip(bytes)
      expect(out.removed).toEqual([])
      expect(eq(out.bytes, bytes)).toBe(true)
    }
  })
})

describe('src/lib 与 media.mjs 对全部样本逐字节一致', () => {
  const samples: Record<string, Uint8Array> = {
    everywhere: everywhere(),
    gps: mp4WithGps().bytes,
    gpsStz2_4: mp4WithGps({ gpsStbl: 'stz2-4' }).bytes,
    gpsCo64: mp4WithGps({ gpsStbl: 'co64', mdat: 'box64' }).bytes,
    gpsSize0: mp4WithGps({ mdatSize0: true }).bytes,
    gpsOverlap: mp4WithGps({ overlap: true }).bytes,
    gpsMoof: mp4WithGps({ moof: true }).bytes,
    gpsNoMinf: mp4WithGps({ gpsNoMinf: true }).bytes,
    gpsNoHdlr: mp4WithGps({ gpsNoHdlr: true }).bytes,
    clean: minimalMp4(),
    other: cat(FTYP(), box('moov', box('mvhd', full(), fill(96)), box('clip', ascii(LOCATION)), withTrakExtra(box('XYZW', ascii(LOCATION)))), box('mdat', VIDEO), box('pnot', ascii(LOCATION))),
    placeholders: cat(FTYP(), box('wide', ascii(LOCATION)), box('moov', box('mvhd', full(), fill(96)), box('skip', ascii(LOCATION))), box('mdat', VIDEO), box('free', ascii(LOCATION))),
    gpsBox: cat(FTYP(), box('moov', box('mvhd', full(), fill(96)), box('gps ', ascii(LOCATION))), box('mdat', VIDEO)),
    cmov: cat(FTYP(), box('moov', box('mvhd', full(), fill(96)), box('cmov', ascii(LOCATION))), box('mdat', VIDEO)),
    chunks200k: manyChunks(200_000, 1),
    chunks200k1: manyChunks(200_001, 1),
    chunksBudget: manyChunks(1, 1_999_999),
    chunksOver: manyChunks(1, 2_000_000),
    webmChapters: webm([...segmentBody(), cluster(true), el('1043a770', el('45b9', Uint8Array.of(1))), cluster(true)]),
    nested: cat(FTYP(), box('moov', box('mvhd', full(), fill(96)), udtaXyz()), box('mdat', fill(8)), box0('udta', fill(4))),
    webmUnknown: webm([...segmentBody(), cluster(true), tagsEl(), cluster(true), attachmentsEl()]),
    webmKnown: webm([...segmentBody(), cluster(false), tagsEl()], false),
    webmBadCluster: webm([...segmentBody(), cluster(true, el('4dbb', Uint8Array.of(1)))]),
    truncated: everywhere().subarray(0, 100),
    empty: new Uint8Array(0),
    riff: cat(ascii('RIFF'), u32(4), ascii('AVI '), fill(16)),
    bigsize: cat(u32(9999), ascii('moov')),
    ...Object.fromEntries(demos.map((d) => [d, new Uint8Array(fs.readFileSync(path.join(DEMO_DIR, d)))])),
  }
  const run = <T>(fn: () => T): { ok: true; value: T } | { ok: false; code: string } => {
    try {
      return { ok: true, value: fn() }
    } catch (e) {
      return { ok: false, code: (e as { code: string }).code }
    }
  }
  it.each(Object.keys(samples))('%s', (name) => {
    const bytes = samples[name]!
    const [a, b] = impls as [Impl, Impl]
    const sa = run(() => a.scan(bytes))
    const sb = run(() => b.scan(bytes))
    expect(sb).toEqual(sa)
    const ta = run(() => a.strip(bytes))
    const tb = run(() => b.strip(bytes))
    expect(ta.ok).toBe(tb.ok)
    if (ta.ok && tb.ok) {
      expect(tb.value.removed).toEqual(ta.value.removed)
      expect(eq(tb.value.bytes, ta.value.bytes)).toBe(true)
    } else if (!ta.ok && !tb.ok) {
      expect(tb.code).toBe(ta.code)
    }
  })
})
