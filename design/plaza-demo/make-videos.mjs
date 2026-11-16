/* eslint-disable no-undef -- 手动运行的 node 脚本，页内回调使用浏览器全局，不参与构建 */
/**
 * 生成广场的 4 段演示视频与封面帧（DATA §24.1），输出到 public/demo/plaza/：
 *   node design/plaza-demo/make-videos.mjs
 *   node design/plaza-demo/make-videos.mjs --posters basketball-shot   # 只重出封面帧（改了 posterAt 时用），MP4 不动；不给名字就是全部
 * 依赖本机的 Google Chrome（Playwright channel: 'chrome'）：画面由 scenes.js 在 canvas 上逐帧绘制（按帧号算时刻，不录实时），
 * WebCodecs 的 VideoEncoder 编成 H.264（High@4.0，30fps，不带 B 帧），mp4.mjs 封成 MP4；封面帧是 posterAt 时刻的整帧 WebP。
 * 不用 ffmpeg，不用第三方素材。结束后自检：首尾帧一致（循环不跳）、大小在额度内。播放自检见 verify-videos.mjs（webkit）。
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { chromium } from '@playwright/test'

import { muxMp4 } from './mp4.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const OUT = path.resolve(here, '../../public/demo/plaza')
const FPS = 30
const NAMES = ['walk-dusk', 'coffee-pour', 'basketball-shot', 'vibecoding-typing']
const MAX_BYTES = 1.5 * 1024 * 1024
const MAX_TOTAL = 6 * 1024 * 1024
/** 码率按面积给：画面是平涂色块，H.264 压得很小 */
const BITS_PER_PIXEL_SECOND = 1.6
/** 只重出封面帧：编码器每次输出的字节不保证一样，没改画面就不要重写 MP4 */
const postersAt = process.argv.indexOf('--posters')
const POSTERS_ONLY = postersAt !== -1
const only = POSTERS_ONLY ? process.argv.slice(postersAt + 1) : []
for (const name of only) if (!NAMES.includes(name)) throw new Error(`没有这段视频：${name}`)

const browser = await chromium.launch({ channel: 'chrome' })
const page = await browser.newPage()
// WebCodecs 只在安全上下文里有：用一个假的 https 地址装一张空页
await page.route('https://plaza-demo.local/**', (route) => route.fulfill({ contentType: 'text/html', body: '<!doctype html><meta charset="utf-8"><title>plaza demo</title>' }))
await page.goto('https://plaza-demo.local/')
await page.addScriptTag({ path: path.join(here, 'scenes.js') })

let total = 0
for (const name of only.length > 0 ? only : NAMES) {
  if (POSTERS_ONLY) {
    const b64 = await page.evaluate(async (name) => {
      const scene = window.SCENES[name]
      const canvas = new OffscreenCanvas(scene.width, scene.height)
      const ctx = canvas.getContext('2d')
      ctx.reset()
      scene.draw(ctx, scene.posterAt)
      const blob = await canvas.convertToBlob({ type: 'image/webp', quality: 0.86 })
      if (blob.type !== 'image/webp') throw new Error(`封面帧不是 WebP（${blob.type}）`)
      const u8 = new Uint8Array(await blob.arrayBuffer())
      let s = ''
      for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode(...u8.subarray(i, i + 0x8000))
      return btoa(s)
    }, name)
    const poster = Buffer.from(b64, 'base64')
    fs.writeFileSync(path.join(OUT, `${name}-poster.webp`), poster)
    console.log(`${name}-poster.webp  ${poster.length} B`)
    continue
  }
  const result = await page.evaluate(
    async ({ name, fps, bpps }) => {
      const scene = window.SCENES[name]
      const { width, height, duration } = scene
      const canvas = new OffscreenCanvas(width, height)
      const ctx = canvas.getContext('2d')
      const frames = Math.round(duration * fps)
      // 每帧从干净的画布状态画起（lineCap、globalAlpha 等不从上一帧带过来）
      const render = (t) => {
        ctx.reset()
        scene.draw(ctx, t)
      }

      // 循环自检：t=0 与 t=D 两帧逐像素比较
      render(0)
      const a = ctx.getImageData(0, 0, width, height).data
      render(duration)
      const b = ctx.getImageData(0, 0, width, height).data
      let loopDiff = 0
      for (let i = 0; i < a.length; i += 1) loopDiff = Math.max(loopDiff, Math.abs(a[i] - b[i]))

      const chunks = []
      let config = null
      const encoder = new VideoEncoder({
        output: (chunk, meta) => {
          if (meta?.decoderConfig?.description && !config) config = meta.decoderConfig
          const data = new Uint8Array(chunk.byteLength)
          chunk.copyTo(data)
          chunks.push({ key: chunk.type === 'key', ts: chunk.timestamp, data })
        },
        error: (e) => {
          throw e
        },
      })
      encoder.configure({
        codec: 'avc1.640028',
        width,
        height,
        bitrate: Math.round(width * height * bpps),
        bitrateMode: 'variable',
        framerate: fps,
        latencyMode: 'quality',
        avc: { format: 'avc' },
      })
      for (let i = 0; i < frames; i += 1) {
        render(i / fps)
        const frame = new VideoFrame(canvas, { timestamp: Math.round((i * 1e6) / fps), duration: Math.round(1e6 / fps) })
        encoder.encode(frame, { keyFrame: i % (fps * 2) === 0 })
        frame.close()
        while (encoder.encodeQueueSize > 8) await new Promise((r) => setTimeout(r, 1))
      }
      await encoder.flush()
      encoder.close()

      // 封面帧：posterAt 时刻的整帧，WebP
      render(scene.posterAt)
      const poster = await canvas.convertToBlob({ type: 'image/webp', quality: 0.86 })

      const toB64 = (u8) => {
        let s = ''
        for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode(...u8.subarray(i, i + 0x8000))
        return btoa(s)
      }
      const desc = new Uint8Array(config.description instanceof ArrayBuffer ? config.description : config.description.buffer)
      return {
        width,
        height,
        frames,
        loopDiff,
        codec: config.codec,
        avcC: toB64(desc),
        poster: toB64(new Uint8Array(await poster.arrayBuffer())),
        posterType: poster.type,
        samples: chunks.map((c) => ({ key: c.key, ts: c.ts, data: toB64(c.data) })),
      }
    },
    { name, fps: FPS, bpps: BITS_PER_PIXEL_SECOND },
  )

  // 输出顺序必须就是显示顺序（没有 B 帧），否则这个简易封装要写 ctts
  result.samples.forEach((s, i, all) => {
    if (i > 0 && s.ts <= all[i - 1].ts) throw new Error(`${name}: 编码器输出了重排帧（B 帧），需要 ctts`)
  })
  if (result.samples.length !== result.frames) throw new Error(`${name}: 帧数不对 ${result.samples.length}/${result.frames}`)
  if (result.posterType !== 'image/webp') throw new Error(`${name}: 封面帧不是 WebP（${result.posterType}）`)
  if (result.loopDiff > 2) throw new Error(`${name}: 首尾帧不一致（最大差 ${result.loopDiff}），循环会跳`)

  const mp4 = muxMp4({
    width: result.width,
    height: result.height,
    fps: FPS,
    avcC: Buffer.from(result.avcC, 'base64'),
    samples: result.samples.map((s) => ({ key: s.key, data: Buffer.from(s.data, 'base64') })),
  })
  if (mp4.length > MAX_BYTES) throw new Error(`${name}.mp4 ${mp4.length} 字节，超过 1.5MB`)
  total += mp4.length
  fs.writeFileSync(path.join(OUT, `${name}.mp4`), mp4)
  const poster = Buffer.from(result.poster, 'base64')
  fs.writeFileSync(path.join(OUT, `${name}-poster.webp`), poster)
  console.log(
    `${name}.mp4  ${result.width}×${result.height}  ${(result.frames / FPS).toFixed(2)}s  ${result.codec}  ${(mp4.length / 1024).toFixed(0)}KB  ` +
      `poster ${(poster.length / 1024).toFixed(0)}KB  首尾帧最大差 ${result.loopDiff}`,
  )
}
await browser.close()
if (POSTERS_ONLY) process.exit(0)
if (total > MAX_TOTAL) throw new Error(`四段合计 ${total} 字节，超过 6MB`)
console.log(`合计 ${(total / 1024).toFixed(0)}KB`)
