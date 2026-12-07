/**
 * V1.4-3 F4/F5 轻量单元守卫：
 * - gs.settings.videoMuted 读写与脏值防御
 * - mediaViewerBus 状态订阅与开闭
 * - tabReselect 路由映射与事件广播
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { getVideoMutedPreference, setVideoMutedPreference, VIDEO_MUTED_KEY } from '@/components/mediaPreference'
import {
  closeMediaViewer,
  getMediaViewerSnapshot,
  openMediaViewer,
  subscribeMediaViewer,
} from '@/components/mediaViewerBus'
import { emitTabReselect, tabKeyForPath } from '@/app/shell/tabReselect'

describe('V1.4-3 媒体查看器偏好与状态总线', () => {
  const mem = new Map<string, string>()

  beforeEach(() => {
    mem.clear()
    vi.stubGlobal('window', {
      localStorage: {
        getItem: (k: string) => mem.get(k) ?? null,
        setItem: (k: string, v: string) => void mem.set(k, v),
        removeItem: (k: string) => void mem.delete(k),
      },
    })
  })

  afterEach(() => {
    closeMediaViewer()
    vi.unstubAllGlobals()
  })

  it('videoMuted 偏好：未存返回 null，1/0 严格映射，非法值返回 null', () => {
    expect(getVideoMutedPreference()).toBeNull()
    setVideoMutedPreference(true)
    expect(mem.get(VIDEO_MUTED_KEY)).toBe('1')
    expect(getVideoMutedPreference()).toBe(true)
    setVideoMutedPreference(false)
    expect(mem.get(VIDEO_MUTED_KEY)).toBe('0')
    expect(getVideoMutedPreference()).toBe(false)
    mem.set(VIDEO_MUTED_KEY, 'invalid')
    expect(getVideoMutedPreference()).toBeNull()
  })

  it('mediaViewerBus 打开 / 关闭通知订阅者，重复关闭不重复通知', () => {
    const listener = vi.fn()
    const unsub = subscribeMediaViewer(listener)
    expect(getMediaViewerSnapshot()).toBeNull()

    openMediaViewer({
      kind: 'images',
      images: [{ ref: '/demo/1.jpg', width: 600, height: 800 }],
      initialIndex: 0,
      label: '测试图片',
      postId: 'p1',
    })
    const first = getMediaViewerSnapshot()
    expect(listener).toHaveBeenCalledTimes(1)
    expect(first?.payload.kind).toBe('images')

    openMediaViewer({
      kind: 'images',
      images: [{ ref: '/demo/2.jpg', width: 600, height: 800 }],
      initialIndex: 0,
      label: '测试图片 2',
      postId: 'p2',
    })
    const second = getMediaViewerSnapshot()
    expect(second?.id).toBeGreaterThan(first!.id)

    closeMediaViewer()
    expect(listener).toHaveBeenCalledTimes(3)
    expect(getMediaViewerSnapshot()).toBeNull()

    closeMediaViewer()
    expect(listener).toHaveBeenCalledTimes(3)
    unsub()
  })

  it('tabKeyForPath 仅映射四个一级导航根路径', () => {
    expect(tabKeyForPath('/')).toBe('nearby')
    expect(tabKeyForPath('/plaza')).toBe('plaza')
    expect(tabKeyForPath('/messages')).toBe('messages')
    expect(tabKeyForPath('/me')).toBe('me')
    expect(tabKeyForPath('/plaza/123')).toBeNull()
    expect(tabKeyForPath('/search')).toBeNull()
    // 无订阅者时广播不抛错
    expect(() => emitTabReselect('plaza')).not.toThrow()
  })
})
