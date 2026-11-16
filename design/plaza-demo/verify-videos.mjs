/* eslint-disable no-undef -- 手动运行的 node 脚本，页内回调使用浏览器全局，不参与构建 */
/**
 * 演示视频自检（DATA §24.1），在 Playwright 的 webkit 里（Safari 内核，能解 H.264）：
 *   node design/plaza-demo/verify-videos.mjs [输出目录]
 * 逐个检查：能解码、像素与表一致、时长与表一致（误差 ≤100ms）、封面帧是同像素的 WebP、循环播放能跨过结尾接着走。
 * 给了输出目录时，另存一张每段 6 个时刻的拼图 PNG，方便目检。
 */
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { webkit } from '@playwright/test'

const here = path.dirname(fileURLToPath(import.meta.url))
const DIR = path.resolve(here, '../../public/demo/plaza')
const outDir = process.argv[2]
const TABLE = [
  { name: 'walk-dusk', width: 720, height: 1280, ms: 6000 },
  { name: 'coffee-pour', width: 720, height: 960, ms: 6000 },
  { name: 'basketball-shot', width: 1280, height: 720, ms: 5000 },
  { name: 'vibecoding-typing', width: 720, height: 720, ms: 8000 },
]

// 媒体要支持 Range 请求，webkit 才肯按流播放
const server = http.createServer((req, res) => {
  const file = path.join(DIR, path.basename(decodeURIComponent(req.url ?? '/')))
  if (!fs.existsSync(file)) {
    res.writeHead(404).end()
    return
  }
  const size = fs.statSync(file).size
  const type = file.endsWith('.mp4') ? 'video/mp4' : file.endsWith('.webp') ? 'image/webp' : 'text/html'
  const range = /bytes=(\d+)-(\d*)/.exec(req.headers.range ?? '')
  if (range) {
    const start = Number(range[1])
    const end = range[2] ? Number(range[2]) : size - 1
    res.writeHead(206, { 'Content-Type': type, 'Content-Range': `bytes ${start}-${end}/${size}`, 'Content-Length': end - start + 1, 'Accept-Ranges': 'bytes' })
    fs.createReadStream(file, { start, end }).pipe(res)
  } else {
    res.writeHead(200, { 'Content-Type': type, 'Content-Length': size, 'Accept-Ranges': 'bytes' })
    fs.createReadStream(file).pipe(res)
  }
})
await new Promise((r) => server.listen(0, '127.0.0.1', r))
const base = `http://127.0.0.1:${server.address().port}`

const browser = await webkit.launch()
const page = await browser.newPage()
await page.goto(`${base}/none.html`).catch(() => {})
let failed = false
for (const row of TABLE) {
  const r = await page.evaluate(
    async ({ url, poster }) => {
      const wait = (el, ev, timeout = 10000) =>
        new Promise((res, rej) => {
          const t = setTimeout(() => rej(new Error(`timeout ${ev}`)), timeout)
          el.addEventListener(ev, () => (clearTimeout(t), res()), { once: true })
          el.addEventListener('error', () => (clearTimeout(t), rej(new Error('error'))), { once: true })
        })
      const v = document.createElement('video')
      v.muted = true
      v.playsInline = true
      v.preload = 'auto'
      document.body.append(v)
      const ready = wait(v, 'loadeddata')
      v.src = url
      await ready
      const out = { width: v.videoWidth, height: v.videoHeight, durationMs: Math.round(v.duration * 1000), frames: [] }
      // 6 个时刻取帧，确认真的解得出画面（不是全黑）
      const canvas = document.createElement('canvas')
      const scale = 200 / Math.max(v.videoWidth, v.videoHeight)
      canvas.width = Math.round(v.videoWidth * scale)
      canvas.height = Math.round(v.videoHeight * scale)
      const ctx = canvas.getContext('2d')
      for (let i = 0; i < 6; i += 1) {
        const seek = wait(v, 'seeked')
        v.currentTime = (v.duration * i) / 6 + 0.05
        await seek
        ctx.drawImage(v, 0, 0, canvas.width, canvas.height)
        const px = ctx.getImageData(0, 0, canvas.width, canvas.height).data
        let lum = 0
        for (let p = 0; p < px.length; p += 4) lum += px[p] + px[p + 1] + px[p + 2]
        out.frames.push({ lum: Math.round(lum / (px.length / 4) / 3), png: canvas.toDataURL('image/png') })
      }
      // 循环：从结尾前 0.4 秒播，应当回到开头接着走
      v.loop = true
      v.currentTime = v.duration - 0.4
      await wait(v, 'seeked')
      await v.play()
      const t0 = performance.now()
      let wrapped = false
      while (performance.now() - t0 < 2500) {
        await new Promise((r) => setTimeout(r, 50))
        if (v.currentTime < 1 && v.currentTime > 0.05) {
          wrapped = true
          break
        }
      }
      out.loopWrapped = wrapped && !v.paused
      v.pause()
      v.remove()
      const img = new Image()
      img.src = poster
      await img.decode()
      out.poster = { width: img.naturalWidth, height: img.naturalHeight }
      return out
    },
    { url: `${base}/${row.name}.mp4`, poster: `${base}/${row.name}-poster.webp` },
  )
  const size = fs.statSync(path.join(DIR, `${row.name}.mp4`)).size
  const posterBytes = fs.readFileSync(path.join(DIR, `${row.name}-poster.webp`))
  const isWebp = posterBytes.subarray(0, 4).toString() === 'RIFF' && posterBytes.subarray(8, 12).toString() === 'WEBP'
  const ok =
    r.width === row.width &&
    r.height === row.height &&
    Math.abs(r.durationMs - row.ms) <= 100 &&
    r.frames.every((f) => f.lum > 20) &&
    r.loopWrapped &&
    isWebp &&
    r.poster.width === row.width &&
    r.poster.height === row.height
  failed ||= !ok
  console.log(
    `${ok ? 'OK ' : 'BAD'} ${row.name}.mp4 ${r.width}×${r.height} ${r.durationMs}ms ${(size / 1024).toFixed(0)}KB` +
      ` | 帧亮度 ${r.frames.map((f) => f.lum).join('/')} | 循环 ${r.loopWrapped ? '接上' : '没接上'}` +
      ` | poster ${isWebp ? 'webp' : '非 webp'} ${r.poster.width}×${r.poster.height} ${(posterBytes.length / 1024).toFixed(0)}KB`,
  )
  if (outDir) {
    fs.mkdirSync(outDir, { recursive: true })
    r.frames.forEach((f, i) => fs.writeFileSync(path.join(outDir, `${row.name}-${i}.png`), Buffer.from(f.png.split(',')[1], 'base64')))
  }
}
await browser.close()
server.close()
if (failed) process.exit(1)
