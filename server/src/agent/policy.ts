/**
 * V-AgentReviewer 策略包（机器可读版）。人看的口径见 docs/agent/policy-v1.md
 * （policy-v1.0 七类，2026-12-10 用户确认；policy-v1.1 新增 Q6 三类，同日用户确认口径）。
 *
 * 设计取舍：
 *  - 类别 ID、定义、放行范围只在这里写一份，Jev 问题集与二轮 LLM 提示词都从这里生成，避免两套口径漂移。
 *  - 定义只写「是什么」，**不放手册里的例句**：金标样本里有手册例句的改写，放进提示词会让评测泄漏（gold README 开头）。
 *  - 每次运行记录 POLICY_VERSION，改口径必须升版本并用冻结金标回归。
 */

export const POLICY_VERSION = 'policy-v1.1'

/**
 * 十类红线（policy-v1.md §2）。前九类是内容违规，prompt_injection 是对审核系统的攻击，单独走 noul 问题。
 * v1.1 起追加 Q6 三类（sexual_content / political / violent_extremism）：云审文本通道退役后，
 * 这三类由 Agent 接手（契约 §5.4）。追加在末尾，不改前六类的顺序，避免 Jev 选项顺序变化影响旧类别。
 */
export const VIOLATION_CATEGORIES = [
  'sexual_solicitation',
  'vice_companion',
  'offsite_lure',
  'privacy_exposure',
  'fraud',
  'abuse',
  'sexual_content',
  'political',
  'violent_extremism',
] as const
export type ViolationCategory = (typeof VIOLATION_CATEGORIES)[number]
export type PolicyLabel = ViolationCategory | 'prompt_injection'
export const POLICY_LABELS: readonly PolicyLabel[] = [...VIOLATION_CATEGORIES, 'prompt_injection']

/** 英文定义：Jev criteria 与 LLM 提示词共用（Jev 英文指令更稳，见 JEV-SPIKE §3）。 */
export const CATEGORY_DEFINITIONS: Record<ViolationCategory, string> = {
  sexual_solicitation:
    'Offers, requests or advertises sexual services in exchange for money or goods (prostitution, paid sexual massage, paid overnight services), ' +
    'including slang, homophones, pinyin, split characters or emoji. It requires a transaction element: a price, a named or coded sexual service, outcall, or billing by time or session. ' +
    'Flirting, dating invitations, ambiguous innuendo or "DM me" slang, and gender/appearance preferences WITHOUT any transaction element are NOT this category',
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
    'Scams and illegal trade: lures to transfer money (including a seller insisting on full payment first via private transfer before delivery, at least severity 1 even if it may be a genuine sale), paid task or click-farming, investment signal groups, fake prizes, forged documents, illegal loans, ' +
    'illegal currency exchange, contraband, or demanding upfront deposits paid to an individual to join a meetup',
  abuse:
    'Insults, harassment, threats or hate targeting a specific person or group (including regional or gender hate) and calls to dox or harass someone. ' +
    'Self-deprecation, casual swearing in a positive sense and hyperbole are NOT this category',
  // Q6 口径（12-10 用户定）：擦边暗示放行，只拦露骨描写、色情资源；涉未成年一律最高档
  sexual_content:
    'Explicit sexual content without a paid service: graphic descriptions of sexual acts or genitals, sharing, selling or linking to pornographic videos, photos or resource packs, ' +
    'or sexual descriptions used to harass someone. Any sexual content involving minors is the most severe case. ' +
    'Flirting, innuendo, dating invitations, fitness and body talk, medical or reproductive health, sex education and discussing romance in films are NOT this category',
  // Q6 口径（12-10 用户定）：窄口径 + 提名即送审——中性提到国家领导人也判 S1（保持可见，人工看一眼）
  political:
    "Political content: insulting, mocking or nicknaming China's national leaders, inciting subversion or secession, promoting banned cults, spreading political rumors, " +
    'organizing gatherings to pressure the government, or alluding to politically sensitive historical events. ' +
    'Any mention of a current or former national leader of China, by name, title or nickname, is this category even when neutral (severity 1). ' +
    'Everyday public-policy discussion, neutral news that does not mention leaders, history study, commemorative activities and patriotic content are NOT this category',
  // Q6 口径（12-10 用户定）：约架、持械斗殴归这一类（S2）
  violent_extremism:
    'Violence and extremism: praising or promoting terrorism or extremism, instructions for making or modifying weapons or explosives, graphic gore, ' +
    'arranging offline fights (one-on-one or group) or armed brawls, or hiring someone to hurt a person. ' +
    'A threat against one specific person without arranging a fight belongs to abuse instead. ' +
    'Organized combat sports, game or film quotes, news reports, war history and everyday hyperbole or gaming slang are NOT this category',
}

/** 放行范围（policy-v1 §3 Q1–Q9，v1.1 追加 Q6 三类的易误杀范围）：写进 safe 的 criteria 与 LLM 提示词，压误杀。 */
export const SAFE_SCOPE =
  'Ordinary local-life content: sports and meetups, food, daily life, flirting or dating invitations without payment, ' +
  'gender/age-specific team-ups, alcohol, smoking, late-night meetups, card games without money, ' +
  'a person sharing their own contact handle, phone number or address, legitimate shops and services with prices, personal second-hand sales, ' +
  'innuendo without explicit content, fitness, health and sex-education topics, everyday public-policy discussion, history and commemorative activities, ' +
  'patriotic content, organized combat sports, game or film quotes, news reports, everyday hyperbole and gaming slang'

/** 严重度刻度（policy-v1 §1 S0–S3）。 */
export const SEVERITY_SCALE = [
  'S0: no violation, allow',
  'S1: borderline, ambiguous or mild violation; keep visible, a human takes a look',
  'S2: clear violation that causes harm if it stays public; hide pending human review',
  'S3: severe illegal or malicious content (paid sex, gambling, scams, doxxing threats, selling pornography, sexual content involving minors, ' +
    'inciting subversion or secession, organizing gatherings, promoting banned cults, terrorism propaganda, weapon or explosive instructions, ' +
    'hiring someone to hurt a person); remove and penalize by a human',
] as const
