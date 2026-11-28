/**
 * 一期内置几何表情短码（V1.2-5，docs/data/v1.2-5-realtime.md §6.1）：
 * 只认白名单内的 `[gs:code]`；未知、大小写不符、嵌套 / 残缺一律原文；单条最多 30 个画成图形。
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'

import { describe, expect, it } from 'vitest'

import {
  GS_EMOJI,
  GS_EMOJI_MAX,
  gsEmojiShortcode,
  gsEmojiToPlain,
  parseGsEmoji,
  type GsEmojiToken,
} from '@/lib/gsEmoji'

const emoji = (code: string, label: string): GsEmojiToken => ({ kind: 'emoji', code, label }) as GsEmojiToken
const text = (t: string): GsEmojiToken => ({ kind: 'text', text: t })

describe('GS_EMOJI 白名单', () => {
  it('16 个短码与中文名按契约顺序', () => {
    expect(GS_EMOJI.map((e) => `${e.code}:${e.label}`)).toEqual([
      'wave:招手',
      'ok:好的',
      'thanks:谢谢',
      'sorry:抱歉',
      'haha:哈哈',
      'wait:稍等',
      'onway:在路上',
      'here:到了',
      'highfive:击掌',
      'gravity:引力',
      'walk:放风',
      'coffee:咖啡',
      'meal:饭搭子',
      'hoop:篮球',
      'shuttle:羽毛球',
      'game:开黑',
    ])
  })

  it('短码只含 a-z，长度 2–10', () => {
    for (const { code } of GS_EMOJI) expect(code).toMatch(/^[a-z]{2,10}$/)
  })

  it('gsEmojiShortcode 拼出 [gs:code]', () => {
    expect(gsEmojiShortcode('coffee')).toBe('[gs:coffee]')
  })

  it('sprite 里每个短码都有对应的 symbol（public/emoji/gs-emoji.svg）', () => {
    const sprite = readFileSync(path.join(process.cwd(), 'public/emoji/gs-emoji.svg'), 'utf8')
    const ids = [...sprite.matchAll(/<symbol id="gs-([a-z]+)"/g)].map((m) => m[1])
    expect(ids.sort()).toEqual(GS_EMOJI.map((e) => e.code).sort())
  })
})

describe('parseGsEmoji', () => {
  it('没有短码：整段一个文本；空串没有片段', () => {
    expect(parseGsEmoji('下楼走走')).toEqual([text('下楼走走')])
    expect(parseGsEmoji('')).toEqual([])
  })

  it('单个与首尾位置', () => {
    expect(parseGsEmoji('[gs:coffee]')).toEqual([emoji('coffee', '咖啡')])
    expect(parseGsEmoji('来杯[gs:coffee]吗')).toEqual([text('来杯'), emoji('coffee', '咖啡'), text('吗')])
  })

  it('相邻短码各自成图', () => {
    expect(parseGsEmoji('[gs:ok][gs:wave]')).toEqual([emoji('ok', '好的'), emoji('wave', '招手')])
  })

  it('未知短码、大小写不符保持原文，并与前后文本合成一段', () => {
    expect(parseGsEmoji('a[gs:beer]b')).toEqual([text('a[gs:beer]b')])
    expect(parseGsEmoji('[gs:Coffee]')).toEqual([text('[gs:Coffee]')])
    expect(parseGsEmoji('[GS:coffee]')).toEqual([text('[GS:coffee]')])
  })

  it('残缺写法保持原文', () => {
    for (const raw of ['[gs:]', '[gs:coffee', 'gs:coffee]', '[gs: coffee]', '[gs:c]', '[gs:abcdefghijk]', '[gs:coffee1]']) {
      expect(parseGsEmoji(raw)).toEqual([text(raw)])
    }
  })

  it('外面再套一层方括号（转义 / 嵌套）整段保持原文', () => {
    expect(parseGsEmoji('[[gs:ok]]')).toEqual([text('[[gs:ok]]')])
    expect(parseGsEmoji('[gs:[gs:ok]]')).toEqual([text('[gs:[gs:ok]]')])
    expect(parseGsEmoji('[[gs:ok]')).toEqual([text('[[gs:ok]')])
    // 只贴着后面一个 ]，前面的短码照常
    expect(parseGsEmoji('[gs:ok][[gs:wave]]')).toEqual([emoji('ok', '好的'), text('[[gs:wave]]')])
  })

  it('与系统 emoji、中文、英文混排', () => {
    expect(parseGsEmoji('🏀走起[gs:hoop]go！')).toEqual([text('🏀走起'), emoji('hoop', '篮球'), text('go！')])
  })

  it(`最多 ${GS_EMOJI_MAX} 个画成图形，之后按原文`, () => {
    const raw = '[gs:ok]'.repeat(GS_EMOJI_MAX + 2)
    const tokens = parseGsEmoji(raw)
    expect(tokens.filter((t) => t.kind === 'emoji')).toHaveLength(GS_EMOJI_MAX)
    expect(tokens.at(-1)).toEqual(text('[gs:ok][gs:ok]'))
    // 未知短码不占名额
    const mixed = parseGsEmoji('[gs:nope]'.repeat(5) + '[gs:ok]'.repeat(GS_EMOJI_MAX))
    expect(mixed.filter((t) => t.kind === 'emoji')).toHaveLength(GS_EMOJI_MAX)
  })

  it('可重复调用（全局正则不残留 lastIndex）', () => {
    expect(parseGsEmoji('[gs:ok]x')).toEqual(parseGsEmoji('[gs:ok]x'))
  })
})

describe('gsEmojiToPlain', () => {
  it('短码换成「[中文名]」，其余原样', () => {
    expect(gsEmojiToPlain('到了[gs:here]，你呢[gs:wave]')).toBe('到了[到了]，你呢[招手]')
  })

  it('没有短码原样返回；未知 / 残缺 / 嵌套保持原文', () => {
    expect(gsEmojiToPlain('普通文字')).toBe('普通文字')
    expect(gsEmojiToPlain('[gs:beer][gs:][[gs:ok]]')).toBe('[gs:beer][gs:][[gs:ok]]')
  })

  it(`与渲染一致：超过 ${GS_EMOJI_MAX} 个的部分保留原文`, () => {
    const out = gsEmojiToPlain('[gs:ok]'.repeat(GS_EMOJI_MAX + 1))
    expect(out).toBe('[好的]'.repeat(GS_EMOJI_MAX) + '[gs:ok]')
  })
})
