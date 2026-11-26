/**
 * 陌生人首条消息请求的链接与联系方式拦截（DATA §35.2）。
 * 平台无关纯函数：零 React / DOM / window 引用，供服务端与本机内存 store 共用。
 */

/** 不可见字符与表情胶水字符（按码点转义，避免拆分或绕过拦截） */
const INVISIBLE_CHARS =
  /\u200D|\u034F|\u17B4|\u17B5|[\u00AD\u061C\u115F\u1160\u180E\u200B\u200C\u200E\u200F\u202A-\u202E\u2060-\u2069\u2800\u3164\uFEFF\uFFA0]|[\uFE00-\uFE0F]|[\u{E0000}-\u{E007F}]|\p{Cf}/gu

const PROTOCOL_RE = /https?:\s*\/\//i
const WWW_RE = /(?<![a-z0-9_])www\.(?:[a-z0-9-]{2,}|[a-z0-9-]+\.[a-z0-9-]+)/i
const DOMAIN_RE =
  /(?<![a-z0-9_@])[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*\.(?:com|cn|net|org|io|me|cc|top|xyz|tv|vip|info|biz|ltd|icu|wang|tech|cloud|store|online|site|dev|app|gg|ly|edu|gov|mil|ai)(?=$|[^a-z0-9])|(?<![a-z0-9_@])(?:youtu\.be|t\.co|g\.co)(?=$|[^a-z0-9])/i
const EMAIL_RE = /[a-z0-9._%+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}(?=$|[^a-z0-9])/i
const WXID_RE = /(?<![a-z0-9_])wxid_[a-z0-9_-]{4,}/i

/** 独立日期（YYYY-MM-DD / YYYY.MM.DD），避免误伤「2026-11-25 见面」之类正常约时间句子 */
const STANDALONE_DATE_RE =
  /(?<![\d\-—–−·•.])(?:19|20)\d{2}[-.](?:0?[1-9]|1[0-2])[-.](?:0?[1-9]|[12]\d|3[01])(?![\d\-—–−·•.])/g

/** 连续或以空白 / 横线 / 圆点隔开的 ≥ 7 位数字（手机号、座机、QQ 号等） */
const DIGIT_RUN_RE = /(?:\d[\s\-—–−·•.]*){6,}\d/

const PLATFORM_RE =
  /(?:微\s*信|(?<![a-z])v\s*信|(?<![a-z])we\s*chat(?![a-z])|(?<![a-z])(?:vx|wx)(?![a-z](?![a-z0-9_.-]*[\d_.-]))|(?<![a-z])qq(?![a-z])|扣\s*扣|企\s*鹅|电\s*报|(?<![a-z])telegram(?![a-z])|(?<![a-z])tg(?![a-z])|小\s*红\s*书|(?<![a-z])xhs(?![a-z])|抖\s*音|(?<![a-z])dy(?![a-z])|微\s*博|(?<![a-z])wb(?![a-z]))/gi

const HANDLE_CONNECTOR_RE = /^(?:\s*(?:号|id|账号|账户|名|是|为|搜|找|加我?|联系|[吧呀]?\s*[:：=＝]))*\s*/i
const EXPLICIT_CONNECTOR_RE = /[:：=＝]|(?:号|id|账号|账户|搜)/i
const AT_HANDLE_RE = /^@[a-z0-9_.\-\u4e00-\u9fa5]{2,}/i
/** 尾部先行断言先排除「后面隔着分隔符还有数字」，防贪婪回溯截短数量词（code-v1.1-4 L-1①：「100000粉丝」） */
const NUMERIC_ID_RE =
  /^(?:\d[ \t\-—–−·•.]*){4,}\d(?!\d)(?!\s*(?:粉丝|粉|赞|阅读|播放|收藏|评论|转发|浏览|万|千|百|十|w|k|元|块|毛|分|米|公里|km|m|步|天|年|月|日|小时|分钟|秒|点|次|楼|岁|人|位|条|篇|张|个))/i
const EXPLICIT_ASCII_HANDLE_RE = /^[a-z0-9][a-z0-9_.-]{2,}/i
const EXPLICIT_SPACED_HANDLE_RE = /^(?=(?:[a-z0-9_.-][ \t]*){4,}[a-z0-9_.-])(?=[a-z0-9_.\- \t]*[\d_-])(?:[a-z0-9_.-][ \t]*){5,}/i
const STRUCTURED_ASCII_HANDLE_RE = /^(?=[a-z0-9_.-]*[a-z])(?=[a-z0-9_.-]*[\d_.-])[a-z0-9][a-z0-9_.-]{3,}/i
const PLAIN_ASCII_HANDLE_RE = /^[a-z]{5,}/i

const NON_HANDLE_WORDS = new Set([
  'about',
  'apple',
  'audio',
  'check',
  'china',
  'click',
  'daily',
  'drink',
  'email',
  'emoji',
  'funny',
  'group',
  'happy',
  'hello',
  'hotel',
  'image',
  'login',
  'lunch',
  'match',
  'movie',
  'music',
  'night',
  'phone',
  'photo',
  'plane',
  'please',
  'share',
  'sorry',
  'sport',
  'store',
  'story',
  'study',
  'super',
  'thank',
  'thanks',
  'today',
  'train',
  'video',
  'voice',
  'world',
])

function hasPlatformContactPattern(normalized: string): boolean {
  PLATFORM_RE.lastIndex = 0
  let match: RegExpExecArray | null
  while ((match = PLATFORM_RE.exec(normalized)) !== null) {
    const tail = normalized.slice(match.index + match[0].length)
    const connMatch = HANDLE_CONNECTOR_RE.exec(tail)
    const connector = connMatch?.[0] ?? ''
    const rest = tail.slice(connector.length)
    if (!rest) continue

    if (AT_HANDLE_RE.test(rest)) return true

    const hasExplicitConnector = EXPLICIT_CONNECTOR_RE.test(connector)
    if (hasExplicitConnector) {
      if (NUMERIC_ID_RE.test(rest)) return true
      const explicitMatch = EXPLICIT_ASCII_HANDLE_RE.exec(rest)
      if (explicitMatch && !NON_HANDLE_WORDS.has(explicitMatch[0].toLowerCase())) return true
      if (EXPLICIT_SPACED_HANDLE_RE.test(rest)) return true
      continue
    }

    // 日期在开头时替换成的空格要去掉，否则会绕过数字号与带数字 / 符号的账号串的 ^ 锚定（code-v1.1-4 L-1②）；
    // 纯字母词只看没去空格的原串：「qq 2026-11-25 coffee」这类带日期的正常句子不再被误判（code-v1.1-5 L-2）
    const withoutDates = rest.replace(STANDALONE_DATE_RE, ' ')
    const trimmed = withoutDates.trimStart()
    if (NUMERIC_ID_RE.test(trimmed)) return true
    if (STRUCTURED_ASCII_HANDLE_RE.test(trimmed)) return true
    const plainMatch = PLAIN_ASCII_HANDLE_RE.exec(withoutDates)
    if (plainMatch && !NON_HANDLE_WORDS.has(plainMatch[0].toLowerCase())) {
      return true
    }
  }
  return false
}

/**
 * 识别文本中是否包含链接、邮箱、手机号/QQ号或引流账号串。
 * 规整全角与零宽字符，放过「下午3点」「200米」「2026-11-25」「能加个微信吗」等正常表达。
 */
export function containsLinkOrContact(text: string): boolean {
  if (typeof text !== 'string' || !text) return false
  const normalized = text.replace(INVISIBLE_CHARS, '').normalize('NFKC')
  if (!normalized) return false

  if (PROTOCOL_RE.test(normalized)) return true
  if (WWW_RE.test(normalized)) return true
  if (DOMAIN_RE.test(normalized)) return true
  if (EMAIL_RE.test(normalized)) return true
  if (WXID_RE.test(normalized)) return true

  const withoutDates = normalized.replace(STANDALONE_DATE_RE, ' ')
  if (DIGIT_RUN_RE.test(withoutDates)) return true

  return hasPlatformContactPattern(normalized)
}
