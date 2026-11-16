/* eslint-disable no-undef -- 手动运行的 node 脚本，页内回调使用浏览器全局，不参与构建 */
/**
 * 生成 E2E 用的小视频（WebM，VP8/VP9），输出到本目录：
 *   node tests/fixtures/plaza/make-videos.mjs
 * 用 chromium 的 canvas.captureStream + MediaRecorder 录制，不依赖 ffmpeg；长视频要真实录 75 秒。
 * 画面每 0.5 秒换一种颜色并写上时间，方便断言「换封面帧」后封面不同。
 * 带音轨的 clip-audio-480x270.webm（12 秒，正弦波）用 OscillatorNode 接 MediaStreamDestination 录入；只重生成它：node tests/fixtures/plaza/make-videos.mjs audio
 * 产物：clip-portrait-360x640.webm（3 秒）、clip-landscape-640x360.webm（3 秒）、clip-mid-480x270.webm（20 秒，封面滑杆用）、clip-long-160x90.webm（75 秒）
 */
import path from 'node:path'
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'

import { chromium } from '@playwright/test'

const here = path.dirname(fileURLToPath(import.meta.url))
const JOBS = [
  { name: 'clip-portrait-360x640.webm', w: 360, h: 640, seconds: 3, fps: 10, bps: 150_000 },
  { name: 'clip-landscape-640x360.webm', w: 640, h: 360, seconds: 3, fps: 10, bps: 150_000 },
  { name: 'clip-mid-480x270.webm', w: 480, h: 270, seconds: 20, fps: 5, bps: 60_000 },
  { name: 'clip-long-160x90.webm', w: 160, h: 90, seconds: 75, fps: 2, bps: 20_000 },
  { name: 'clip-audio-480x270.webm', w: 480, h: 270, seconds: 12, fps: 5, bps: 60_000, audio: true },
]
const only = process.argv[2] === 'audio' ? JOBS.filter((j) => j.audio) : JOBS.filter((j) => !j.audio || !process.argv[2])

const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] })
const page = await browser.newPage()
await page.goto('about:blank')
for (const job of only) {
  const base64 = await page.evaluate(async ({ w, h, seconds, fps, bps, audio }) => {
    const canvas = document.createElement('canvas')
    canvas.width = w
    canvas.height = h
    const ctx = canvas.getContext('2d')
    const stream = canvas.captureStream(fps)
    if (audio) {
      const ac = new AudioContext()
      await ac.resume()
      const osc = ac.createOscillator()
      const gain = ac.createGain()
      gain.gain.value = 0.1
      const dest = ac.createMediaStreamDestination()
      osc.connect(gain).connect(dest)
      osc.start()
      for (const track of dest.stream.getAudioTracks()) stream.addTrack(track)
    }
    const rec = new MediaRecorder(stream, { mimeType: 'video/webm', videoBitsPerSecond: bps })
    const chunks = []
    rec.ondataavailable = (e) => e.data.size && chunks.push(e.data)
    const done = new Promise((r) => (rec.onstop = r))
    const t0 = performance.now()
    rec.start(500)
    const draw = () => {
      const t = (performance.now() - t0) / 1000
      ctx.fillStyle = `hsl(${Math.floor(t * 2) * 60 % 360} 70% 50%)`
      ctx.fillRect(0, 0, w, h)
      ctx.fillStyle = '#fff'
      ctx.font = `${Math.round(h / 6)}px sans-serif`
      ctx.fillText(t.toFixed(1), 10, h / 2)
    }
    await new Promise((resolve) => {
      const id = setInterval(() => {
        draw()
        if ((performance.now() - t0) / 1000 >= seconds) { clearInterval(id); resolve() }
      }, 1000 / fps)
    })
    rec.stop()
    await done
    const blob = new Blob(chunks, { type: 'video/webm' })
    const buf = new Uint8Array(await blob.arrayBuffer())
    let s = ''
    for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000))
    return btoa(s)
  }, job)
  fs.writeFileSync(path.join(here, job.name), Buffer.from(base64, 'base64'))
  console.log(job.name, fs.statSync(path.join(here, job.name)).size, 'bytes')
}
await browser.close()
