import { application } from '/Users/zy/Personal/引力切片GravitySlice/sites/functions/routes.mjs'
import { createFakeSiteDb } from '/Users/zy/Personal/引力切片GravitySlice/tests/support/fake-site-db.ts'
import { createSiteHarness, type SiteApplication } from '/Users/zy/Personal/引力切片GravitySlice/tests/support/site-impl.ts'
import { FULL_SCHEMA } from './schema'

export const T0 = Date.UTC(2026, 10, 21, 4, 0, 0) // 北京 12:00

export function harness(opts: { app?: SiteApplication; db?: (fake: ReturnType<typeof createFakeSiteDb>) => unknown; imageTotalLimit?: number; imageChunkBytes?: number; startMs?: number } = {}) {
  const fake = createFakeSiteDb({ schema: FULL_SCHEMA })
  const base = (opts.app ?? application) as (deps: Record<string, unknown>) => ReturnType<SiteApplication>
  const app = ((deps: Record<string, unknown>) =>
    base({ ...deps, imageTotalLimit: opts.imageTotalLimit, imageChunkBytes: opts.imageChunkBytes })) as unknown as SiteApplication
  return createSiteHarness({ application: app, fake, startMs: opts.startMs ?? T0, db: opts.db ? opts.db(fake) : undefined })
}

function u16(n: number) { return [(n >> 8) & 255, n & 255] }
const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0))

/** 结构合法的 JPEG：APP0 + 可选段 + SOF0(w,h) + SOS + 随机熵编码（无 0xFF）+ EOI + 可选尾巴 */
export function jpeg(w: number, h: number, o: { size?: number; extra?: number[][]; tail?: number[] } = {}): Uint8Array {
  const head = [0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, ...ascii('JFIF'), 0, 1, 1, 0, 0, 1, 0, 1, 0, 0]
  for (const seg of o.extra ?? []) head.push(...seg)
  head.push(0xff, 0xc0, 0x00, 0x11, 0x08, ...u16(h), ...u16(w), 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1)
  head.push(0xff, 0xda, 0x00, 0x0c, 3, 1, 0, 2, 0x11, 3, 0x11, 0, 0x3f, 0)
  const bodyLen = Math.max(16, (o.size ?? 2048) - head.length - 2 - (o.tail?.length ?? 0))
  const body = new Uint8Array(bodyLen)
  for (let i = 0; i < bodyLen; i++) body[i] = (i * 31 + 7) % 255 // 不含 0xFF
  const out = new Uint8Array(head.length + bodyLen + 2 + (o.tail?.length ?? 0))
  out.set(head, 0); out.set(body, head.length); out.set([0xff, 0xd9], head.length + bodyLen)
  if (o.tail) out.set(o.tail, head.length + bodyLen + 2)
  return out
}
export const app1 = (payload: number[]) => [0xff, 0xe1, ...u16(payload.length + 2), ...payload]
export const EXIF_SEG = app1([...ascii('Exif'), 0, 0, 0x4d, 0x4d, 0, 0x2a, 0, 0, 0, 8])
export const XMP_SEG = app1([...ascii('http://ns.adobe.com/xap/1.0/'), 0, ...ascii('<x:xmpmeta/>')])

function le32(n: number) { return [n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >>> 24) & 255] }
function chunk(fourcc: string, payload: number[]) { const pad = payload.length & 1 ? [0] : []; return [...ascii(fourcc), ...le32(payload.length), ...payload, ...pad] }

/** VP8L 无损 WebP；extra 是额外的块；vp8x 给出时先放 VP8X（flags, w, h） */
export function webp(w: number, h: number, o: { extra?: number[][]; vp8xFlags?: number; size?: number; tail?: number[] } = {}): Uint8Array {
  const bits = ((w - 1) & 0x3fff) | (((h - 1) & 0x3fff) << 14)
  const fill = Math.max(8, (o.size ?? 1024) - 40)
  const vp8l = chunk('VP8L', [0x2f, ...le32(bits), ...Array.from({ length: fill }, (_, i) => (i * 13) & 255)])
  const parts: number[] = []
  if (o.vp8xFlags !== undefined) parts.push(...chunk('VP8X', [o.vp8xFlags, 0, 0, 0, (w - 1) & 255, ((w - 1) >> 8) & 255, 0, (h - 1) & 255, ((h - 1) >> 8) & 255, 0]))
  for (const e of o.extra ?? []) parts.push(...e)
  parts.push(...vp8l)
  const riff = [...ascii('RIFF'), ...le32(parts.length + 4), ...ascii('WEBP'), ...parts, ...(o.tail ?? [])]
  return new Uint8Array(riff)
}
export const webpChunk = chunk
