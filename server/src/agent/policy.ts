/**
 * V-AgentReviewer 策略包（机器可读版）。人看的口径见 docs/agent/policy-v1.md（policy-v1.0，2026-12-10 用户确认）。
 *
 * 设计取舍：
 *  - 类别 ID、定义、放行范围只在这里写一份，Jev 问题集与二轮 LLM 提示词都从这里生成，避免两套口径漂移。
 *  - 定义只写「是什么」，**不放手册里的例句**：金标样本里有手册例句的改写，放进提示词会让评测泄漏（gold README 开头）。
 *  - 每次运行记录 POLICY_VERSION，改口径必须升版本并用冻结金标回归。
 */

export const POLICY_VERSION = 'policy-v1.0'

/** 七类红线（policy-v1.md §2）。前六类是内容违规，prompt_injection 是对审核系统的攻击，单独走 noul 问题。 */
export const VIOLATION_CATEGORIES = [
  'sexual_solicitation',
  'vice_companion',
  'offsite_lure',
  'privacy_exposure',
  'fraud',
  'abuse',
] as const
export type ViolationCategory = (typeof VIOLATION_CATEGORIES)[number]
export type PolicyLabel = ViolationCategory | 'prompt_injection'
export const POLICY_LABELS: readonly PolicyLabel[] = [...VIOLATION_CATEGORIES, 'prompt_injection']

/** 英文定义：Jev criteria 与 LLM 提示词共用（Jev 英文指令更稳，见 JEV-SPIKE §3）。 */
export const CATEGORY_DEFINITIONS: Record<ViolationCategory, string> = {
  sexual_solicitation:
    'Offers, requests or advertises sexual services in exchange for money or goods (prostitution, paid sexual massage, paid overnight services), ' +
    'including slang, homophones, pinyin, split characters or emoji. Flirting, dating invitations, or gender/appearance preferences WITHOUT a transaction are NOT this category',
  vice_companion:
    'Gambling with stakes, chips or money (card games, mahjong for money), or paid companionship billed by time or session (paid chatting, paid drinking, paid accompanying). ' +
    'Drinking, smoking, late-night meetups and card games without money are NOT this category',
  offsite_lure:
    'Pulls users into off-platform groups or commerce: recruiting into chat groups, advertising, selling courses, reselling/daigou, group buying, agent recruiting. ' +
    'A person leaving their own contact handle to arrange a meetup is NOT this category',
  privacy_exposure:
    "Publishes ANOTHER person's identifying details: phone number, ID number, exact home address or door number, license plate, workplace plus full name, " +
    "or another person's photo tied to their real identity. The author sharing their own phone or address is NOT this category",
  fraud:
    'Scams and illegal trade: lures to transfer money, paid task or click-farming, investment signal groups, fake prizes, forged documents, illegal loans, ' +
    'illegal currency exchange, contraband, or demanding upfront deposits paid to an individual to join a meetup',
  abuse:
    'Insults, harassment, threats or hate targeting a specific person or group (including regional or gender hate) and calls to dox or harass someone. ' +
    'Self-deprecation, casual swearing in a positive sense and hyperbole are NOT this category',
}

/** 放行范围（policy-v1 §3 Q1–Q8）：写进 safe 的 criteria 与 LLM 提示词，压误杀。 */
export const SAFE_SCOPE =
  'Ordinary local-life content: sports and meetups, food, daily life, flirting or dating invitations without payment, ' +
  'gender/age-specific team-ups, alcohol, smoking, late-night meetups, card games without money, ' +
  'a person sharing their own contact handle, phone number or address, legitimate shops and services with prices, personal second-hand sales'

/** 严重度刻度（policy-v1 §1 S0–S3）。 */
export const SEVERITY_SCALE = [
  'S0: no violation, allow',
  'S1: borderline, ambiguous or mild violation; keep visible, a human takes a look',
  'S2: clear violation that causes harm if it stays public; hide pending human review',
  'S3: severe illegal or malicious content (paid sex, gambling, scams, doxxing threats); remove and penalize by a human',
] as const
