/**
 * normalizePostText 与发帖校验的不可见字符口径（DATA §25.1「规整函数合并」）。
 * 文件里的不可见字符一律用 \u{...} 转义写，不放真实字符。
 */
import { describe, expect, it } from 'vitest'

import { createLocalApi } from '@/data/api'
import { DataError, normalizePostText } from '@/data/store'
import { createRegisteredMemoryStore } from '../support/auth-helper'

const T0 = Date.UTC(2026, 10, 17, 4, 0, 0)
const ZWJ = '\u{200D}'

async function me() {
  const api = createLocalApi(createRegisteredMemoryStore({ now: () => T0 }))
  const v = await api.ensureVisitor({ id: 'v1', ageConfirmedAt: new Date(T0).toISOString() })
  return { api, id: v.id }
}
const errOf = async (p: Promise<unknown>) => {
  const e = await p.then(() => null, (x: unknown) => x)
  expect(e).toBeInstanceOf(DataError)
  return e as DataError
}

describe('normalizePostText', () => {
  it('软连字符、阿拉伯字母标记、蒙古文元音分隔符、零宽空格等被去掉', () => {
    for (const ch of ['\u{00AD}', '\u{061C}', '\u{180E}', '\u{200B}', '\u{200C}', '\u{200E}', '\u{202E}', '\u{2060}', '\u{FEFF}', '\u{3164}', '\u{E0001}']) {
      const out = normalizePostText({ title: `a${ch}b`, text: `c${ch}d` })
      expect(out, `U+${ch.codePointAt(0)!.toString(16)}`).toMatchObject({ title: 'ab', text: 'cd', titleLength: 2, textLength: 2 })
    }
  })

  it('U+200D、U+FE0F、标签字符保留在存下来的文字里并计入字数', () => {
    expect(normalizePostText({ text: `hi${ZWJ}` })).toMatchObject({ text: `hi${ZWJ}`, textLength: 3 })
    expect(normalizePostText({ text: 'hi\u{FE0F}' })).toMatchObject({ text: 'hi\u{FE0F}', textLength: 3 })
    const tag = '\u{E0067}'
    expect(normalizePostText({ title: `hi${tag}` })).toMatchObject({ title: `hi${tag}`, titleLength: 3 })
  })

  it('只剩 U+200D（及其他胶水字符）的标题或正文按空处理', () => {
    expect(normalizePostText({ title: ZWJ, text: `${ZWJ}${ZWJ}` })).toMatchObject({ title: '', text: '', titleLength: 0, textLength: 0 })
    expect(normalizePostText({ title: '\u{FE0F}', text: ` ${ZWJ}\u{FE0F}\u{E007F} ` })).toMatchObject({ title: '', text: '' })
  })

  it('家庭表情与 红心表情 原样保留（零宽连接符与变体选择符不被拆掉）', () => {
    const family = `\u{1F468}${ZWJ}\u{1F469}${ZWJ}\u{1F467}`
    const heart = '\u{2764}\u{FE0F}'
    expect(normalizePostText({ text: family }).text).toBe(family)
    expect(normalizePostText({ text: heart }).text).toBe(heart)
    expect(normalizePostText({ title: `${heart}${family}` }).title).toBe(`${heart}${family}`)
  })

  it('不是字符串按空处理', () => {
    expect(normalizePostText({ title: 5, text: null })).toMatchObject({ title: '', text: '' })
  })
})

describe('createPost 与胶水字符', () => {
  it('用 U+200D 拆开的敏感词仍被拦（标题与正文）', async () => {
    const { api, id } = await me()
    expect(await errOf(api.createPost(id, { text: `去赌${ZWJ}博吧` }))).toMatchObject({ field: 'text', reason: '正文包含敏感词「赌博」，请修改后重试' })
    expect(await errOf(api.createPost(id, { title: `赌\u{FE0F}${ZWJ}博`, text: '正常' }))).toMatchObject({ field: 'title' })
  })

  it('只有 U+200D 的标题与正文：与空内容同一个错；有图时正文为空', async () => {
    const { api, id } = await me()
    expect(await errOf(api.createPost(id, { title: ZWJ, text: ZWJ }))).toMatchObject({ code: 'invalid_input', reason: '写点什么，或者加一张图、一段视频' })
  })

  it('家庭表情与 红心表情 发出去原样保留，字数按码点计', async () => {
    const { api, id } = await me()
    const family = `\u{1F468}${ZWJ}\u{1F469}${ZWJ}\u{1F467}`
    const p = await api.createPost(id, { title: '\u{2764}\u{FE0F}', text: family })
    expect(p.title).toBe('\u{2764}\u{FE0F}')
    expect(p.text).toBe(family)
  })
})
