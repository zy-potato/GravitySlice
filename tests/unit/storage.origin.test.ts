/**
 * src/app/storage.ts 的 gs.origin（DATA §9.5、§19.3）：label 可缺省，不合法的 label 只丢 label、坐标照用；
 * 形状或范围不对的坐标仍整条丢弃。用内存桩代替 window.localStorage，不依赖 DOM。
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { storage } from '../../src/app/storage'

let store: Map<string, string>
const g = globalThis as unknown as { window?: unknown }
let original: unknown

beforeEach(() => {
  original = g.window
  store = new Map()
  g.window = {
    localStorage: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    },
  }
})
afterEach(() => {
  g.window = original
})

const put = (value: unknown) => store.set('gs.origin', typeof value === 'string' ? value : JSON.stringify(value))
const COORD = { lat: 31.2, lng: 121.4, snapped: true as const }

describe('gs.origin 的 label 兼容', () => {
  it('旧数据没有 label：坐标照用，结果里没有 label 键', () => {
    put(COORD)
    expect(storage.getOrigin()).toEqual(COORD)
    expect('label' in storage.getOrigin()!).toBe(false)
  })

  it('合法 label 原样带回（首尾空白去掉；恰好 40 字可以）', () => {
    put({ ...COORD, label: '  望京SOHO  ' })
    expect(storage.getOrigin()).toEqual({ ...COORD, label: '望京SOHO' })
    put({ ...COORD, label: '长'.repeat(40) })
    expect(storage.getOrigin()).toEqual({ ...COORD, label: '长'.repeat(40) })
    put({ ...COORD, label: '😀'.repeat(40) }) // 按码位计，不按 UTF-16 长度
    expect(storage.getOrigin()).toEqual({ ...COORD, label: '😀'.repeat(40) })
  })

  const badLabels: Array<[string, unknown]> = [
    ['非字符串（数字）', 42], ['非字符串（对象）', { a: 1 }], ['非字符串（数组）', ['x']], ['null', null],
    ['空串', ''], ['纯空白', '   '], ['超 40 字', '长'.repeat(41)], ['超 40 个 emoji', '😀'.repeat(41)],
  ]
  for (const [title, label] of badLabels) {
    it(`label ${title}：只丢 label，坐标照用，存储不被清掉`, () => {
      put({ ...COORD, label })
      expect(storage.getOrigin()).toEqual(COORD)
      expect(store.has('gs.origin')).toBe(true)
    })
  }

  it('坐标本身不合法（缺 snapped、越界、非数字、坏 JSON）仍整条丢弃并清掉', () => {
    for (const bad of [{ lat: 31.2, lng: 121.4, label: '地点' }, { ...COORD, lat: 999, label: '地点' }, { ...COORD, lng: '121.4', label: '地点' }, '{oops']) {
      put(bad)
      expect(storage.getOrigin()).toBeNull()
    }
    put({ ...COORD, lat: 999 })
    storage.getOrigin()
    expect(store.has('gs.origin')).toBe(false)
  })

  it('placeId 形式不受影响；setOrigin 写入的 label 能读回', () => {
    put({ placeId: 'sh-bund' })
    expect(storage.getOrigin()).toEqual({ placeId: 'sh-bund' })
    storage.setOrigin({ ...COORD, label: '国贸测试' })
    expect(storage.getOrigin()).toEqual({ ...COORD, label: '国贸测试' })
  })
})
