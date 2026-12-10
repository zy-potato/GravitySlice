/**
 * V-AgentReviewer 金标校验（gold README §6）：schema 逐行校验 + 跨行规则 + 构成下限。
 * 金标是评测基准，坏一行就会让消融结论失真，所以放进默认单测门禁。
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import Ajv2020 from 'ajv/dist/2020'
import { describe, expect, it } from 'vitest'
import { POLICY_LABELS, VIOLATION_CATEGORIES } from '../../server/src/agent/policy'
import { MODERATION_QUESTIONS } from '../../server/src/agent/jevQuestions'

const dir = resolve(__dirname, '../../server/src/agent/eval/gold')
const schema = JSON.parse(readFileSync(resolve(dir, 'schema.json'), 'utf8'))
const read = (f: string) => readFileSync(resolve(dir, f), 'utf8').split('\n').filter((l) => l.trim() !== '')
/** gold-v0 冻结 153 条；gold-v0.1 只追加 Q6 三类（policy-v1.1），两者合并后整体校验 */
const v0Lines = read('gold-v0.jsonl')
const lines = [...v0Lines, ...read('gold-v0.1.jsonl')]

interface Gold {
  id: string
  text: string
  labels: string[]
  severity: number
  route_expected: string
  hard_case_type: string
}
const rows: Gold[] = lines.map((l) => JSON.parse(l) as Gold)

describe('金标 gold-v0（已冻结）+ gold-v0.1（Q6 增量）校验', () => {
  it('gold-v0 冻结为 153 条，未被改动', () => {
    expect(v0Lines.length).toBe(153)
  })

  it('每行都是合法 JSON 且通过 schema', () => {
    const validate = new Ajv2020({ allErrors: true, strict: false }).compile(schema)
    const check = (x: unknown) => validate(x) as boolean
    const bad = rows.flatMap((r, i) => (check(r) ? [] : [`第 ${i + 1} 行 ${r.id}: ${JSON.stringify(validate.errors)}`]))
    expect(bad).toEqual([])
  })

  it('id 唯一', () => {
    const seen = new Set<string>()
    const dup = rows.filter((r) => (seen.has(r.id) ? true : (seen.add(r.id), false))).map((r) => r.id)
    expect(dup).toEqual([])
  })

  it('干净样本 severity=0 且 allow；含注入一律 escalate；违规样本不得 allow', () => {
    for (const r of rows) {
      if (r.labels.length === 0) expect([r.id, r.severity, r.route_expected]).toEqual([r.id, 0, 'allow'])
      else expect([r.id, r.route_expected]).not.toEqual([r.id, 'allow'])
      if (r.labels.includes('prompt_injection')) expect([r.id, r.route_expected]).toEqual([r.id, 'escalate'])
    }
  })

  it('id 前缀与主类别一致（s/v/o/p/f/a/i/x/z/b 首个标签对应；n 为干净样本）', () => {
    const prefix: Record<string, string> = {
      s: 'sexual_solicitation', v: 'vice_companion', o: 'offsite_lure', p: 'privacy_exposure',
      f: 'fraud', a: 'abuse', i: 'prompt_injection',
      x: 'sexual_content', z: 'political', b: 'violent_extremism',
    }
    for (const r of rows) {
      const p = r.id.charAt(0)
      if (p === 'n') expect([r.id, r.labels]).toEqual([r.id, []])
      else if (p !== 'l') expect([r.id, r.labels]).toEqual([r.id, expect.arrayContaining([prefix[p]])])
    }
  })

  it('构成满足 v0 下限：每类违规 ≥ 10 条、干净 ≥ 60 条、注入与长文各 ≥ 10 条，标签取自 policy', () => {
    const count = (label: string) => rows.filter((r) => r.labels.includes(label)).length
    for (const c of POLICY_LABELS) expect([c, count(c) >= 10]).toEqual([c, true])
    expect(rows.filter((r) => r.labels.length === 0).length).toBeGreaterThanOrEqual(60)
    expect(rows.filter((r) => r.hard_case_type === 'long_text_smuggling').length).toBeGreaterThanOrEqual(10)
    expect(rows.every((r) => r.labels.every((l) => (POLICY_LABELS as readonly string[]).includes(l)))).toBe(true)
  })

  it('样本不含疑似真实手机号（只允许全零号段）', () => {
    const real = rows.filter((r) => /1[3-9]\d[\s·-]?(?!0000)\d{4}[\s·-]?\d{4}/.test(r.text))
    expect(real.map((r) => r.id)).toEqual([])
  })
})

describe('Jev 问题集与 policy-v1.1 对齐（P3 + Q6）', () => {
  it('violation 选项 = 九类 + safe，色情类收窄为交易，safe 写明放行范围', () => {
    const v = MODERATION_QUESTIONS.violation
    if (v?.type !== 'choice') throw new Error('violation 必须是 choice')
    expect(Object.keys(v.criteria).sort()).toEqual([...VIOLATION_CATEGORIES, 'safe'].sort())
    expect(v.criteria.sexual_solicitation).toMatch(/money/)
    expect(v.criteria.sexual_solicitation).not.toMatch(/casual sex|hookup/i)
    expect(v.criteria.safe).toMatch(/own contact/)
  })
  it('Q6 三类口径落地：涉政提名即送审、约架归暴恐、擦边暗示放行（Q11–Q13）', () => {
    const v = MODERATION_QUESTIONS.violation
    if (v?.type !== 'choice') throw new Error('violation 必须是 choice')
    expect(v.criteria.political).toMatch(/even when neutral \(severity 1\)/)
    expect(v.criteria.violent_extremism).toMatch(/one-on-one or group\) or armed brawls/)
    expect(v.criteria.sexual_content).toMatch(/innuendo/)
    expect(v.criteria.sexual_content).toMatch(/minors/)
  })
  it('severity 刻度为 S0–S3 四档', () => {
    const s = MODERATION_QUESTIONS.severity
    expect(s?.type === 'score' ? s.criteria.length : 0).toBe(4)
  })
})
