import { Buffer } from 'node:buffer'

/**
 * 最小的 MP4 封装（只有一条 H.264 视频轨，没有 B 帧、没有音轨）：给 make-videos.mjs 用，免得为 4 段演示视频引入依赖。
 * 结构：ftyp → moov（mvhd、trak：tkhd、mdia：mdhd、hdlr、minf：vmhd、dinf、stbl）→ mdat。
 * moov 放在 mdat 之前（faststart），浏览器拿到文件头就能开始播。
 */
const u8 = (n) => Buffer.from([n & 0xff])
const u16 = (n) => {
  const b = Buffer.alloc(2)
  b.writeUInt16BE(n)
  return b
}
const u32 = (n) => {
  const b = Buffer.alloc(4)
  b.writeUInt32BE(n >>> 0)
  return b
}
const zeros = (n) => Buffer.alloc(n)
const str = (s) => Buffer.from(s, 'latin1')

function box(type, ...parts) {
  const body = Buffer.concat(parts)
  return Buffer.concat([u32(body.length + 8), str(type), body])
}
function fullBox(type, version, flags, ...parts) {
  return box(type, u8(version), u8(flags >> 16), u16(flags & 0xffff), ...parts)
}
const MATRIX = Buffer.concat([0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000].map(u32))

/**
 * @param {{ width: number, height: number, fps: number, avcC: Buffer, samples: { data: Buffer, key: boolean }[] }} input
 *   samples 按解码顺序（无 B 帧时也就是显示顺序），每帧时长 1/fps。
 */
export function muxMp4({ width, height, fps, avcC, samples }) {
  const timescale = fps * 1000
  const delta = 1000
  const mediaDuration = samples.length * delta
  const movieDuration = Math.round((samples.length / fps) * 1000)

  const ftyp = box('ftyp', str('isom'), u32(0x200), str('isom'), str('iso2'), str('avc1'), str('mp41'))
  const avc1 = box(
    'avc1',
    zeros(6),
    u16(1), // data_reference_index
    zeros(16),
    u16(width),
    u16(height),
    u32(0x00480000),
    u32(0x00480000),
    zeros(4),
    u16(1), // frame_count
    zeros(32), // compressorname
    u16(0x0018),
    u16(0xffff),
    box('avcC', avcC),
    box('pasp', u32(1), u32(1)),
  )
  const keys = samples.flatMap((s, i) => (s.key ? [i + 1] : []))
  const stbl = (chunkOffset) =>
    box(
      'stbl',
      fullBox('stsd', 0, 0, u32(1), avc1),
      fullBox('stts', 0, 0, u32(1), u32(samples.length), u32(delta)),
      fullBox('stss', 0, 0, u32(keys.length), ...keys.map(u32)),
      fullBox('stsc', 0, 0, u32(1), u32(1), u32(samples.length), u32(1)),
      fullBox('stsz', 0, 0, u32(0), u32(samples.length), ...samples.map((s) => u32(s.data.length))),
      fullBox('stco', 0, 0, u32(1), u32(chunkOffset)),
    )
  const moov = (chunkOffset) =>
    box(
      'moov',
      fullBox('mvhd', 0, 0, u32(0), u32(0), u32(1000), u32(movieDuration), u32(0x00010000), u16(0x0100), zeros(10), MATRIX, zeros(24), u32(2)),
      box(
        'trak',
        fullBox('tkhd', 0, 3, u32(0), u32(0), u32(1), zeros(4), u32(movieDuration), zeros(8), u16(0), u16(0), u16(0), zeros(2), MATRIX, u32(width << 16), u32(height << 16)),
        box(
          'mdia',
          fullBox('mdhd', 0, 0, u32(0), u32(0), u32(timescale), u32(mediaDuration), u16(0x55c4), u16(0)),
          fullBox('hdlr', 0, 0, u32(0), str('vide'), zeros(12), str('VideoHandler\0')),
          box(
            'minf',
            fullBox('vmhd', 0, 1, zeros(8)),
            box('dinf', fullBox('dref', 0, 0, u32(1), fullBox('url ', 0, 1))),
            stbl(chunkOffset),
          ),
        ),
      ),
    )
  // stco 的偏移是定长字段：先量 moov 的长度，再写真实偏移
  const moovSize = moov(0).length
  const mdatBody = Buffer.concat(samples.map((s) => s.data))
  const offset = ftyp.length + moovSize + 8
  return Buffer.concat([ftyp, moov(offset), u32(mdatBody.length + 8), str('mdat'), mdatBody])
}
