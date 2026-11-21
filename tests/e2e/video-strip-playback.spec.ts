/**
 * M3.5-4a 播放验证（DATA §28.2）：给演示 MP4 注入 moov/udta(©xyz) 与 moov/meta(ISO6709) 并修 stco，
 * 用 src/lib 与站点副本 media.mjs 去位置后，在浏览器里仍能播放（readyState>=2）并拖到一半（seeked）。
 * mobile 项目是 webkit、desktop 项目是 chromium，各跑一遍。只用本机 blob，不触网。
 */
import fs from 'node:fs'
import path from 'node:path'

import type { Page } from '@playwright/test'

import { stripVideoLocation, scanVideoMetadata } from '@/lib/videoMetadata'
import * as siteMedia from '../../sites/functions/media.mjs'
import { injectIntoMoov, ISO6709, LOCATION, metaIso6709, udtaXyz, cat } from '../support/video-samples'
import { expect, test } from './helpers'

const DEMO = path.join(process.cwd(), 'public', 'demo', 'plaza', 'basketball-shot.mp4')
const original = new Uint8Array(fs.readFileSync(DEMO))
const has = (b: Uint8Array, s: string) => Buffer.from(b).includes(Buffer.from(s, 'latin1'))

const playAndSeek = (page: Page, bytes: Uint8Array) =>
  page.evaluate(async (b64: string) => {
    const bin = atob(b64)
    const arr = new Uint8Array(bin.length)
    for (let i = 0; i < bin.length; i += 1) arr[i] = bin.charCodeAt(i)
    const url = URL.createObjectURL(new Blob([arr], { type: 'video/mp4' }))
    const v = document.createElement('video')
    v.muted = true
    v.playsInline = true
    v.preload = 'auto'
    v.src = url
    document.body.appendChild(v)
    const once = (ev: string, ms: number) =>
      new Promise<boolean>((resolve) => {
        const t = setTimeout(() => resolve(false), ms)
        v.addEventListener(ev, () => (clearTimeout(t), resolve(true)), { once: true })
      })
    const hadError = () => v.error?.code ?? null
    v.load()
    const loaded = v.readyState >= 2 || (await once('loadeddata', 15_000))
    const duration = v.duration
    const target = duration / 2
    const seeked = once('seeked', 15_000)
    v.currentTime = target
    const didSeek = await seeked
    const result = { loaded, readyState: v.readyState, duration, didSeek, currentTime: v.currentTime, target, error: hadError(), w: v.videoWidth, h: v.videoHeight }
    v.remove()
    URL.revokeObjectURL(url)
    return result
  }, Buffer.from(bytes).toString('base64'))

test.describe('去位置后的 MP4 仍可播放与拖动', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/')
  })

  test('注入 udta(©xyz) + moov/meta(ISO6709) 并修 stco；去位置后 chromium/webkit 可播可拖', async ({ page }) => {
    const injected = injectIntoMoov(original, cat(udtaXyz(), metaIso6709()))
    expect(injected.length).toBe(original.length + udtaXyz().length + metaIso6709().length)
    expect(has(injected, LOCATION)).toBe(true)
    expect(has(injected, ISO6709)).toBe(true)

    const scan = scanVideoMetadata(injected)
    expect(scan.findings).toEqual([
      { path: 'moov/udta', kind: 'udta' },
      { path: 'moov/meta', kind: 'meta' },
    ])

    const stripped = stripVideoLocation(injected)
    expect(stripped.bytes.length).toBe(injected.length)
    expect(has(stripped.bytes, '+31.2304')).toBe(false)
    expect(has(stripped.bytes, 'com.apple.quicktime.location')).toBe(false)
    expect(scanVideoMetadata(stripped.bytes).findings).toEqual([])

    // 站点副本结果逐字节一致
    const viaSite = siteMedia.stripVideoLocation(injected)
    expect(Buffer.compare(Buffer.from(viaSite.bytes), Buffer.from(stripped.bytes))).toBe(0)

    // 注入后的文件本身也要能播，才能说明 stco 修对了（否则「去位置后能播」没有意义）
    const control = await playAndSeek(page, injected)
    expect(control.error, 'control').toBeNull()
    expect(control.readyState).toBeGreaterThanOrEqual(2)

    const r = await playAndSeek(page, stripped.bytes)
    expect(r.error).toBeNull()
    expect(r.loaded).toBe(true)
    expect(r.readyState).toBeGreaterThanOrEqual(2)
    expect(r.duration).toBeGreaterThan(0)
    expect(r.w).toBeGreaterThan(0)
    expect(r.didSeek).toBe(true)
    expect(Math.abs(r.currentTime - r.target)).toBeLessThan(1)
  })

  test('原样演示视频（无位置）处理后同样可播', async ({ page }) => {
    const stripped = stripVideoLocation(original)
    expect(Buffer.compare(Buffer.from(stripped.bytes), Buffer.from(original))).toBe(0)
    const r = await playAndSeek(page, stripped.bytes)
    expect(r.error).toBeNull()
    expect(r.readyState).toBeGreaterThanOrEqual(2)
    expect(r.didSeek).toBe(true)
  })
})
