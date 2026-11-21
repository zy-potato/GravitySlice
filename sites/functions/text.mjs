// 文本校验、敏感词、代号生成、访客相关格式校验。自包含，规则与 src/lib/{sensitive,id}.ts、
// src/data/store.ts 一致（契约测试断言词表与常量相同）。

export const SENSITIVE_WORDS = [
  '赌博', '赌场', '百家乐', '六合彩', '赌球', '色情', '裸聊', '援交', '招嫖', '一夜情',
  '代开发票', '办证', '刻章', '无抵押贷款', '枪支', '弹药', '军火', '毒品', '冰毒', '海洛因',
  '大麻', '迷奸', '迷药', '刷单', '传销',
]

export function containsSensitive(text) {
  for (const word of SENSITIVE_WORDS) {
    if (text.includes(word)) return word
  }
  return null
}

/** 按 Unicode 码点计字数 */
export function charLength(text) {
  return [...text].length
}

/** 返回错误 reason（中文，与内存实现同文案）；通过返回 null */
export function textProblem(text, max, label) {
  if (charLength(text) > max) return `${label}不能超过 ${max} 字`
  const hit = containsSensitive(text)
  if (hit) return `${label}包含敏感词「${hit}」，请修改后重试`
  return null
}

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
const UUID_ANY = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const VISITOR_KEY = /^[A-Za-z0-9_-]{43}$/
const AVATAR_SEED = /^[a-z0-9]{8}$/

export const isVisitorId = (v) => typeof v === 'string' && UUID_V4.test(v)
export const isVisitorKey = (v) => typeof v === 'string' && VISITOR_KEY.test(v)
export const isAvatarSeed = (v) => typeof v === 'string' && AVATAR_SEED.test(v)
export const isUuid = (v) => typeof v === 'string' && UUID_ANY.test(v)

const SEED_CHARS = 'abcdefghijklmnopqrstuvwxyz0123456789'

/** 8 位 [a-z0-9]；randomBytes(n) 返回 n 字节 */
export function newAvatarSeed(randomBytes) {
  let out = ''
  for (const b of randomBytes(8)) out += SEED_CHARS[b % 36]
  return out
}

/** UUID v4（由注入的随机源生成，便于测试可控） */
export function newUuid(randomBytes) {
  const b = randomBytes(16)
  b[6] = (b[6] & 0x0f) | 0x40
  b[8] = (b[8] & 0x3f) | 0x80
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('')
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`
}

const NAME_ADJECTIVES = [
  '散步', '发呆', '晒太阳', '买咖啡', '夜跑', '投篮',
  '摸鱼', '元气满满', '遛弯', '拉伸', '追风', '看云',
  '哼歌', '蹦跶', '犯困', '充电', '冒雨', '追日落', '打哈欠', '躲进云里',
]
const NAME_ANIMALS = [
  '企鹅', '柴犬', '橘猫', '柯基', '考拉', '羊驼',
  '海鸥', '刺猬', '松鼠', '仓鼠', '水獭', '火烈鸟',
  '熊猫', '浣熊', '兔子', '狐狸', '猫头鹰', '水豚', '小恐龙', '金毛',
]

/** 中文代号，如「散步的企鹅」 */
export function newVisitorName(randomBytes) {
  const b = randomBytes(2)
  return `${NAME_ADJECTIVES[b[0] % NAME_ADJECTIVES.length]}的${NAME_ANIMALS[b[1] % NAME_ANIMALS.length]}`
}

// ---- 帖子与评论文字规整（与 src/data/store.ts 的 normalizePostText / normalizeCommentText 同口径，DATA §25.1、§26.1）

/** 直接从存下来的文本里去掉的看不见的字符与双向控制字符（含 U+17B4/17B5、U+2800，code 3b L-1 / L-3a） */
const STRIPPED_CHARS =
  /\u034F|\u17B4|\u17B5|[\u00AD\u061C\u115F\u1160\u180E\u200B\u200C\u200E\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\u2800\u3164\uFEFF\uFFA0\u{E0000}-\u{E001F}]/gu
/** 组成表情用的字符：保留在存下来的文本里，判空与敏感词检查时去掉 */
const EMOJI_GLUE = /\u200D|[\uFE00-\uFE0F]|[\u{E0020}-\u{E007F}]/gu

/** 判空用的文本：去掉表情连接字符 */
export function bareText(text) {
  return text.replace(EMOJI_GLUE, '')
}

/** 敏感词检查用的文本（code 3b L-1 / L-3a）：先去掉不可见与表情连接符，再去空白、格式控制与组合附标，防止拆字绕过 */
export function sensitiveText(text) {
  return bareText(clean(text)).replace(/(?:\s|\p{Cf}|\p{Mn})+/gu, '')
}

const clean = (value) => (typeof value === 'string' ? value.replace(STRIPPED_CHARS, '') : '')
const blankToEmpty = (value) => (bareText(value).trim() === '' ? '' : value)

/** 标题：空白折成一个空格后去首尾；正文：去首尾空白。不是字符串的按空处理，类型由调用方另行校验 */
export function normalizePostText({ title, text }) {
  const t = blankToEmpty(clean(title).replace(/\s+/g, ' ').trim())
  const body = blankToEmpty(clean(text).trim())
  return { title: t, text: body, titleLength: charLength(t), textLength: charLength(body) }
}

/** 评论（DATA §26.1）：去看不见的字符，连续空白与换行并成一个空格，去首尾空白，再数字数 */
export function normalizeCommentText(text) {
  const collapsed = clean(text).replace(/\s+/g, ' ').trim()
  const value = blankToEmpty(collapsed)
  return { text: value, length: charLength(value) }
}

/** 单行文字（搜到的地点名、城市名，DATA §29.1）：同标题的规整 */
export function normalizeLine(value) {
  return blankToEmpty(clean(value).replace(/\s+/g, ' ').trim())
}
