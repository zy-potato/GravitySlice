/**
 * 全平台（Windows / macOS / iOS / Android）视频格式白名单、MIME 归一化与扩展名回退单测。
 */
import { describe, expect, it } from 'vitest'

import {
  extensionForVideoMime,
  isAllowedVideoMime,
  normalizeVideoMime,
  resolveVideoMime,
  VIDEO_FILE_ACCEPT,
  VIDEO_MAX_BYTES,
} from '@/lib/videoFormats'

describe('videoFormats 全平台视频格式识别与归一化', () => {
  it('体积上限放宽至 1 GiB（安全落在 PostgreSQL int32 范围内）', () => {
    expect(VIDEO_MAX_BYTES).toBe(1024 * 1024 * 1024)
    expect(VIDEO_MAX_BYTES).toBeLessThan(2 ** 31 - 1)
    expect(VIDEO_FILE_ACCEPT).toContain('video/*')
    expect(VIDEO_FILE_ACCEPT).toContain('.mkv')
    expect(VIDEO_FILE_ACCEPT).toContain('.avi')
    expect(VIDEO_FILE_ACCEPT).toContain('.mov')
    expect(VIDEO_FILE_ACCEPT).toContain('.3gp')
  })

  it('Windows / macOS / iOS / Android 常见 MIME 与别名全部归一化通过', () => {
    const cases: Array<[string, string, string]> = [
      // iOS / macOS
      ['video/mp4', 'video/mp4', 'mp4'],
      ['video/mp4; codecs="hvc1.1.6.L120.90"', 'video/mp4', 'mp4'],
      ['video/quicktime', 'video/quicktime', 'mov'],
      ['video/x-m4v', 'video/x-m4v', 'm4v'],
      // Windows
      ['video/x-msvideo', 'video/x-msvideo', 'avi'],
      ['video/avi', 'video/x-msvideo', 'avi'],
      ['video/x-ms-wmv', 'video/x-ms-wmv', 'wmv'],
      ['video/x-ms-asf', 'video/x-ms-asf', 'asf'],
      ['video/x-matroska', 'video/x-matroska', 'mkv'],
      ['video/matroska', 'video/x-matroska', 'mkv'],
      ['video/x-flv', 'video/x-flv', 'flv'],
      ['video/mpeg', 'video/mpeg', 'mpg'],
      ['video/mp2t', 'video/mp2t', 'ts'],
      // Android / Web
      ['video/webm', 'video/webm', 'webm'],
      ['video/webm; codecs=vp9,opus', 'video/webm', 'webm'],
      ['video/3gpp', 'video/3gpp', '3gp'],
      ['video/3gpp2', 'video/3gpp2', '3g2'],
      ['video/ogg', 'video/ogg', 'ogv'],
    ]

    for (const [raw, expectedMime, expectedExt] of cases) {
      expect(isAllowedVideoMime(raw), raw).toBe(true)
      const normalized = normalizeVideoMime(raw)
      expect(normalized, raw).toBe(expectedMime)
      expect(extensionForVideoMime(normalized!), raw).toBe(expectedExt)
    }
  })

  it('OS 返回空 MIME 或 application/octet-stream 时按扩展名回退识别', () => {
    expect(resolveVideoMime('', 'screen-recording.mkv')).toBe('video/x-matroska')
    expect(resolveVideoMime('', 'IMG_1024.MOV')).toBe('video/quicktime')
    expect(resolveVideoMime('application/octet-stream', 'capture.avi')).toBe('video/x-msvideo')
    expect(resolveVideoMime('application/octet-stream', 'movie.wmv')).toBe('video/x-ms-wmv')
    expect(resolveVideoMime('application/octet-stream', 'android.3gp')).toBe('video/3gpp')
    expect(resolveVideoMime('application/octet-stream', 'camera.m2ts')).toBe('video/mp2t')
    expect(resolveVideoMime('video/x-custom-vendor', 'clip.flv')).toBe('video/x-flv')
  })

  it('非视频文件一律拒绝（防止伪装文本/图片/压缩包绕过）', () => {
    expect(resolveVideoMime('text/plain', 'notes.txt')).toBeNull()
    expect(resolveVideoMime('text/plain', 'fake.mp4')).toBeNull()
    expect(resolveVideoMime('image/png', 'photo.png')).toBeNull()
    expect(resolveVideoMime('application/zip', 'archive.zip')).toBeNull()
    expect(resolveVideoMime('', 'README.md')).toBeNull()
    expect(resolveVideoMime('application/octet-stream', 'unknown.bin')).toBeNull()
    expect(isAllowedVideoMime('application/octet-stream')).toBe(false)
    expect(isAllowedVideoMime('image/jpeg')).toBe(false)
    // H-2 回归：原型链属性名绝不可绕过校验
    expect(normalizeVideoMime('constructor')).toBeNull()
    expect(normalizeVideoMime('__proto__')).toBeNull()
    expect(normalizeVideoMime('toString')).toBeNull()
    expect(resolveVideoMime('', 'clip.constructor')).toBeNull()
    expect(resolveVideoMime('', 'clip.__proto__')).toBeNull()
    expect(resolveVideoMime('constructor', 'clip.mp4')).toBeNull()
  })
})
