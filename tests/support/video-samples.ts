/**
 * 视频去位置测试的样本构造器（DATA §28.2）：手工拼 MP4/MOV（ISO BMFF）与 WebM（EBML）字节，
 * 以及给真实 MP4 注入 moov/udta、moov/meta 并修 stco/co64 的注入器（E2E 播放验证用）。
 * 纯 Uint8Array，不依赖 DOM。
 */

export const cat = (...parts: Uint8Array[]): Uint8Array => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let o = 0
  for (const p of parts) {
    out.set(p, o)
    o += p.length
  }
  return out
}
export const ascii = (s: string): Uint8Array => Uint8Array.from([...s].map((c) => c.charCodeAt(0) & 255))
export const u32 = (n: number): Uint8Array => Uint8Array.of((n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255)
export const u16 = (n: number): Uint8Array => Uint8Array.of((n >>> 8) & 255, n & 255)
export const fill = (n: number, v = 0): Uint8Array => new Uint8Array(n).fill(v)
export const full = (): Uint8Array => new Uint8Array(4)

/** 32 位大小盒子 */
export const box = (type: string | Uint8Array, ...payload: Uint8Array[]): Uint8Array => {
  const body = cat(...payload)
  return cat(u32(8 + body.length), typeof type === 'string' ? ascii(type) : type, body)
}
/** 64 位大小盒子（size=1 + largesize） */
export const box64 = (type: string, ...payload: Uint8Array[]): Uint8Array => {
  const body = cat(...payload)
  return cat(u32(1), ascii(type), u32(0), u32(16 + body.length), body)
}
/** size=0（延伸到文件尾）盒子，只能放顶层最后 */
export const box0 = (type: string, ...payload: Uint8Array[]): Uint8Array => cat(u32(0), ascii(type), ...payload)

export const hdlr = (handler: string): Uint8Array => box('hdlr', full(), u32(0), ascii(handler), fill(13))

export const LOCATION = '+31.2304+121.4737'
export const ISO6709 = `${LOCATION}+004.000/`
/** ©xyz 的类型字节 A9 78 79 7A */
export const XYZ = Uint8Array.of(0xa9, 0x78, 0x79, 0x7a)
export const XMP_USERTYPE = Uint8Array.from('BE7ACFCB97A942E89C71999491E3AFAC'.match(/../g)!.map((h) => parseInt(h, 16)))

/** Android 风格 moov/udta/©xyz */
export const udtaXyz = (): Uint8Array => box('udta', box(XYZ, u16(LOCATION.length + 1), u16(0x15c7), ascii(`${LOCATION}/`)))
/** QuickTime 风格 moov/meta（mdta + keys + ilst，内含 ISO6709） */
export const metaIso6709 = (): Uint8Array =>
  box(
    'meta',
    full(),
    hdlr('mdta'),
    box('keys', full(), u32(1), box('mdta', ascii('com.apple.quicktime.location.ISO6709'))),
    box('ilst', box(u32(1), box('data', u32(1), u32(0), ascii(ISO6709)))),
  )
/** 顶层 XMP uuid */
export const uuidXmp = (): Uint8Array => box('uuid', XMP_USERTYPE, ascii(`<x:xmpmeta>${LOCATION}</x:xmpmeta>`))

// ---------------------------------------------------------------- 样本表

export const stsc = (entries: [number, number, number][]): Uint8Array => box('stsc', full(), u32(entries.length), ...entries.map(([a, b, c]) => cat(u32(a), u32(b), u32(c))))
/** 固定大小：stsz(8, 4) 表示 sample_size=8、4 个样本；列表：stsz(0, [10, 10]) */
export const stsz = (size: number, countOrList: number | number[]): Uint8Array =>
  Array.isArray(countOrList)
    ? box('stsz', full(), u32(0), u32(countOrList.length), ...countOrList.map(u32))
    : box('stsz', full(), u32(size), u32(countOrList))
export const stz2 = (fieldSize: 4 | 8 | 16, list: number[]): Uint8Array => {
  let data: Uint8Array
  if (fieldSize === 4) {
    data = new Uint8Array(Math.ceil(list.length / 2))
    list.forEach((v, i) => {
      data[i >> 1]! |= i % 2 === 0 ? v << 4 : v
    })
  } else if (fieldSize === 8) data = Uint8Array.from(list)
  else data = cat(...list.map(u16))
  return box('stz2', full(), fill(3), Uint8Array.of(fieldSize), u32(list.length), data)
}
export const stco = (offsets: number[]): Uint8Array => box('stco', full(), u32(offsets.length), ...offsets.map(u32))
export const co64 = (offsets: number[]): Uint8Array => box('co64', full(), u32(offsets.length), ...offsets.map((o) => cat(u32(0), u32(o))))

export const stsd = (): Uint8Array => box('stsd', full(), u32(0))
export const stts = (): Uint8Array => box('stts', full(), u32(0))

/** 一条轨道：mdia{hdlr, minf{stbl{...}}}，extra 放在 trak 末尾（如 udta） */
export const trak = (handler: string, stblChildren: Uint8Array[], ...extra: Uint8Array[]): Uint8Array =>
  box('trak', box('tkhd', full(), fill(80)), box('mdia', hdlr(handler), box('minf', box('stbl', stsd(), stts(), ...stblChildren))), ...extra)

export const FTYP = (): Uint8Array => box('ftyp', ascii('isom'), u32(512), ascii('isomiso2mp41'))

export const VIDEO = fill(64, 0xa1)
export const GPS_BYTES = Uint8Array.from({ length: 20 }, (_, i) => 0x30 + i)
export const AUDIO = fill(32, 0xc3)

export interface GpsSampleOptions {
  gpsStbl?: 'stsz-list' | 'stz2-8' | 'stz2-4' | 'co64'
  mdat?: 'box' | 'box64'
  /** GPS 的 stco 故意指向视频样本（重叠反例） */
  overlap?: boolean
  /** moov 在 mdat 前（size=0 的 mdat 要放最后，所以此时 moov 在前） */
  mdatSize0?: boolean
  /** 末尾再接一个顶层 moof */
  moof?: boolean
  /** GPS 轨道不要 minf（strip 期望 malformed） */
  gpsNoMinf?: boolean
  /** GPS 轨道缺 hdlr（scan 期望 malformed） */
  gpsNoHdlr?: boolean
}

/**
 * 三轨样本：vide（2 个 32 字节样本，一个 chunk）、meta（GPS，2 个 10 字节样本）、soun（4 个 8 字节样本）。
 * 默认布局 ftyp | mdat(VIDEO 64, GPS 20, AUDIO 32) | moov，偏移事先可知。
 */
export function mp4WithGps(opts: GpsSampleOptions = {}): { bytes: Uint8Array; gpsOffset: number; videoOffset: number; audioOffset: number } {
  const ftyp = FTYP()
  const payload = cat(VIDEO, GPS_BYTES, AUDIO)
  const build = (base: number) => {
    const vOff = base
    const gOff = base + 64
    const aOff = base + 84
    const gpsStbl =
      opts.gpsStbl === 'stz2-8' ? [stsc([[1, 2, 1]]), stz2(8, [10, 10]), stco([opts.overlap ? vOff : gOff])]
      : opts.gpsStbl === 'stz2-4' ? [stsc([[1, 2, 1]]), stz2(4, [10, 10]), stco([opts.overlap ? vOff : gOff])]
      : opts.gpsStbl === 'co64' ? [stsc([[1, 2, 1]]), stsz(0, [10, 10]), co64([opts.overlap ? vOff : gOff])]
      : [stsc([[1, 2, 1]]), stsz(0, [10, 10]), stco([opts.overlap ? vOff : gOff])]
    const gpsTrak = opts.gpsNoMinf
      ? box('trak', box('tkhd', full(), fill(80)), box('mdia', hdlr('meta')))
      : opts.gpsNoHdlr
        ? box('trak', box('tkhd', full(), fill(80)), box('mdia', box('minf', box('stbl', stsd(), stts(), ...gpsStbl))))
        : trak('meta', gpsStbl)
    return box(
      'moov',
      box('mvhd', full(), fill(96)),
      trak('vide', [stsc([[1, 2, 1]]), stsz(0, [32, 32]), stco([vOff])]),
      gpsTrak,
      trak('soun', [stsc([[1, 4, 1]]), stsz(8, 4), stco([aOff])]),
    )
  }
  if (opts.mdatSize0) {
    const moovLen = build(0).length
    const base = ftyp.length + moovLen + 8
    return { bytes: cat(ftyp, build(base), box0('mdat', payload)), videoOffset: base, gpsOffset: base + 64, audioOffset: base + 84 }
  }
  const mdat = opts.mdat === 'box64' ? box64('mdat', payload) : box('mdat', payload)
  const base = ftyp.length + (opts.mdat === 'box64' ? 16 : 8)
  const moof = opts.moof ? [box('moof', box('mfhd', full(), u32(1)))] : []
  return { bytes: cat(ftyp, mdat, build(base), ...moof), videoOffset: base, gpsOffset: base + 64, audioOffset: base + 84 }
}

/** 最小合法文件：ftyp + moov(mvhd + children) + mdat */
export const minimalMp4 = (...moovChildren: Uint8Array[]): Uint8Array =>
  cat(FTYP(), box('moov', box('mvhd', full(), fill(96)), ...moovChildren), box('mdat', fill(16, 7)))

/** n 项 stco，偏移都是 base+i*step（不用展开参数，百万项也不爆栈） */
export function stcoMany(n: number, base: number, step = 0): Uint8Array {
  const out = new Uint8Array(16 + n * 4)
  const dv = new DataView(out.buffer)
  dv.setUint32(0, out.length)
  out.set(ascii('stco'), 4)
  dv.setUint32(12, n)
  for (let i = 0; i < n; i += 1) dv.setUint32(16 + i * 4, base + i * step)
  return out
}

/**
 * 一条 meta 轨（nMeta 个 1 字节 chunk，落在 mdat 开头）加一条 vide 轨（nAv 个 chunk，都指向 mdat 后段）。
 * 布局 ftyp | mdat(payloadLen) | moov；mdat 载荷至少 nMeta + 8 字节。
 */
export function manyChunks(nMeta: number, nAv: number): Uint8Array {
  const ftyp = FTYP()
  const payload = fill(nMeta + 16, 0x11)
  const base = ftyp.length + 8
  const moov = box(
    'moov',
    box('mvhd', full(), fill(96)),
    trak('vide', [stsc([[1, 1, 1]]), stsz(1, nAv), stcoMany(nAv, base + nMeta + 4)]),
    trak('meta', [stsc([[1, 1, 1]]), stsz(1, nMeta), stcoMany(nMeta, base, 1)]),
  )
  return cat(ftyp, box('mdat', payload), moov)
}

// ---------------------------------------------------------------- 注入器（真实 MP4）

interface Hdr {
  start: number
  size: number
  type: string
  headerLen: number
}
const rd32 = (b: Uint8Array, o: number) => ((b[o]! << 24) | (b[o + 1]! << 16) | (b[o + 2]! << 8) | b[o + 3]!) >>> 0
const type4 = (b: Uint8Array, o: number) => String.fromCharCode(b[o]!, b[o + 1]!, b[o + 2]!, b[o + 3]!)
const children = (b: Uint8Array, from: number, to: number): Hdr[] => {
  const out: Hdr[] = []
  for (let o = from; o + 8 <= to; ) {
    const size = rd32(b, o)
    out.push({ start: o, size, type: type4(b, o + 4), headerLen: 8 })
    o += size
  }
  return out
}

/**
 * 在 moov 末尾插入 extra 盒子：moov 大小加 N，所有 stco/co64 条目加 N（mdat 在 moov 之后整体后移）。
 * 仅支持 faststart 布局（moov 在 mdat 前）与 32 位盒子大小，足够处理 public/demo/plaza/*.mp4。
 */
export function injectIntoMoov(src: Uint8Array, extra: Uint8Array): Uint8Array {
  const out = cat(src)
  const top = children(out, 0, out.length)
  const moov = top.find((h) => h.type === 'moov')
  const mdat = top.find((h) => h.type === 'mdat')
  if (!moov || !mdat || mdat.start < moov.start) throw new Error('需要 faststart 布局的 MP4')
  const n = extra.length
  const bump = (from: number, to: number) => {
    for (const h of children(out, from, to)) {
      if (h.type === 'stco') {
        const count = rd32(out, h.start + 12)
        for (let i = 0; i < count; i += 1) {
          const p = h.start + 16 + i * 4
          out.set(u32(rd32(out, p) + n), p)
        }
      } else if (h.type === 'co64') {
        const count = rd32(out, h.start + 12)
        for (let i = 0; i < count; i += 1) {
          const p = h.start + 16 + i * 8
          out.set(u32(rd32(out, p + 4) + n), p + 4)
        }
      } else if (['trak', 'mdia', 'minf', 'stbl'].includes(h.type)) bump(h.start + 8, h.start + h.size)
    }
  }
  bump(moov.start + 8, moov.start + moov.size)
  out.set(u32(moov.size + n), moov.start)
  return cat(out.subarray(0, moov.start + moov.size), extra, out.subarray(moov.start + moov.size))
}

// ---------------------------------------------------------------- WebM（EBML）

export const vint = (n: number): Uint8Array => {
  if (n < 127) return Uint8Array.of(0x80 | n)
  const out = new Uint8Array(8)
  out[0] = 0x01
  for (let i = 7, v = n; i >= 1; i -= 1, v = Math.floor(v / 256)) out[i] = v % 256
  return out
}
export const UNKNOWN = Uint8Array.of(0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff)
const hex = (s: string): Uint8Array => Uint8Array.from(s.match(/../g)!.map((h) => parseInt(h, 16)))
/** 已知大小元素 */
export const el = (idHex: string, ...payload: Uint8Array[]): Uint8Array => {
  const body = cat(...payload)
  return cat(hex(idHex), vint(body.length), body)
}
/** 未知大小元素 */
export const elU = (idHex: string, ...payload: Uint8Array[]): Uint8Array => cat(hex(idHex), UNKNOWN, ...payload)

export const ID = { EBML: '1a45dfa3', Segment: '18538067', Info: '1549a966', Tracks: '1654ae6b', Cluster: '1f43b675', Tags: '1254c367', Attachments: '1941a469' }

export const ebmlHeader = (): Uint8Array => el(ID.EBML, el('4282', ascii('webm')))
export const cluster = (unknown: boolean, ...extra: Uint8Array[]): Uint8Array => {
  const kids = [el('e7', Uint8Array.of(0)), el('a3', Uint8Array.of(0x81, 0, 0, 0x80, 1, 2, 3)), el('a3', Uint8Array.of(0x81, 0, 1, 0x80, 4, 5, 6)), ...extra]
  return unknown ? elU(ID.Cluster, ...kids) : el(ID.Cluster, ...kids)
}
export const tagsEl = (): Uint8Array => el(ID.Tags, el('7373', el('67c8', el('45a3', ascii('LOCATION')), el('4487', ascii(LOCATION)))))
export const attachmentsEl = (): Uint8Array => el(ID.Attachments, el('61a7', el('466e', ascii('x.txt')), el('465c', ascii(LOCATION))))
export const segmentBody = (): Uint8Array[] => [el(ID.Info, el('2ad7b1', Uint8Array.of(0x0f, 0x42, 0x40))), el(ID.Tracks, el('ae', el('d7', Uint8Array.of(1))))]
