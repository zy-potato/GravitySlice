/**
 * V1.1-3 陌生人消息请求链接与联系方式拦截单测（src/lib/dmFilter.ts，DATA.md §35.2）。
 * 注：零宽 / 不可见字符一律写成 \uXXXX 转义，禁止在测试文件中写入裸不可见字符。
 */
import { describe, expect, it } from 'vitest'

import { containsLinkOrContact } from '@/lib/dmFilter'

describe('containsLinkOrContact：正样本拦截', () => {
  it('拦截 http / https 协议链接与大小写 / 空白 / 全角变体', () => {
    const cases = [
      '看看这个 http://example.com',
      '点 https://gravity.app/abc 一起去',
      'HTTP://foo.bar/test',
      '点开 https: //example.com/path',
      '全角协议 \uFF48\uFF54\uFF54\uFF50\uFF53\uFF1A//example.com',
    ]
    for (const text of cases) {
      expect(containsLinkOrContact(text), text).toBe(true)
    }
  })

  it('拦截 www. 域名变体', () => {
    const cases = [
      '访问 www.example.com',
      '来 www.abc.cn 看看',
      '去 www.testsite 了解下',
      '大小写 WWW.Gravity.IO',
    ]
    for (const text of cases) {
      expect(containsLinkOrContact(text), text).toBe(true)
    }
  })

  it('拦截 .com / .cn 等常见域名与短域名', () => {
    const cases = [
      '我把行程放 example.com 了',
      '打开 foo.cn 看地图',
      '主站 bar.net/room',
      '社团官网 club.org',
      '联系页 bio.io',
      '频道 t.me/slice_chat',
      '微信短链 u.wechat.com/k8s1',
      '短链 youtu.be/abc123',
      '短链 t.co/xyz',
      '短链 g.co/map',
      '项目主页 demo.dev 或 app.ai',
      '全角域名 ｆｏｏ．ｃｏｍ',
    ]
    for (const text of cases) {
      expect(containsLinkOrContact(text), text).toBe(true)
    }
  })

  it('拦截邮箱地址', () => {
    const cases = [
      '发我邮箱 alice@example.com',
      'bob.work+cafe@sub.mail.org',
      'test_99@company.cn',
      '全角邮箱 ａｌｉｃｅ＠ｅｘａｍｐｌｅ．ｃｏｍ',
    ]
    for (const text of cases) {
      expect(containsLinkOrContact(text), text).toBe(true)
    }
  })

  it('拦截 >= 7 位连续或带分隔符的手机号 / QQ 号 / 座机与 wxid_', () => {
    const cases = [
      '打我电话 13812345678',
      '138 1234 5678 联系我',
      '138-1234-5678',
      '138\u00B71234\u00B75678',
      '138.1234.5678',
      '座机 021\u201455556666',
      '号码 1234567',
      '8888 8888 找我',
      '全角手机号 \uFF11\uFF13\uFF18\uFF11\uFF12\uFF13\uFF14\uFF15\uFF16\uFF17\uFF18',
      '加我 wxid_abc1234',
    ]
    for (const text of cases) {
      expect(containsLinkOrContact(text), text).toBe(true)
    }
  })

  it('识别零宽字符与不可见字符混淆绕过', () => {
    const cases = [
      'h\u200Btt\u200Cps://example.com',
      'w\u200Bw\u200Dw.example.com',
      'ex\u200Bample.\uFEFFcom',
      'alice\u2060@\u200Bexample.com',
      '1\u200B3\u200C8\u200D12345678',
      '微\u200B信：alice_99',
      'v\u200Bx: bob_2026',
      'Q\uFEFFQ\u200B号 98765',
      'w\u200Bxid_test_01',
    ]
    for (const text of cases) {
      expect(containsLinkOrContact(text), text).toBe(true)
    }
  })

  it('拦截微信 / vx / wx / QQ / tg / telegram / 小红书 / 抖音 / 微博引流串', () => {
    const cases = [
      '加我微信 alice_01',
      '微 信 号：bob2026',
      'v信: carol_99',
      'wechat id: dave_77',
      'vx: test_888',
      '加我wx hello99',
      'wx：a b c 1 2 3',
      'qq 12345',
      'QQ号：987654',
      '扣扣: 54321',
      '企鹅号 66688',
      'tg @slice_buddy',
      'telegram: alice_dev',
      '电报号 bob_99',
      '小红书号 xhs_888',
      'xhs: coffee_girl',
      '抖音号：dy_1024',
      'dy: sunny_day1',
      '微博号 @coffee_club',
      'wb: slice_007',
    ]
    for (const text of cases) {
      expect(containsLinkOrContact(text), text).toBe(true)
    }
  })

  it('code-v1.1-3 M-1 回归：平台名紧接“号”与空格拆分/短字母数字句柄必拦', () => {
    const cases = [
      'wx号 a b c 1 2 3',
      '微信号 a b c 1 2 3',
      '微信号 abc',
      'wx号 a12',
      '微信 123456',
      'wx: 10000',
    ]
    for (const text of cases) {
      expect(containsLinkOrContact(text), text).toBe(true)
    }
  })
})

describe('containsLinkOrContact：负样本不误杀', () => {
  it('日常中文问候与线下约伴表达不误杀', () => {
    const cases = [
      '你好呀，我在附近也想下楼喝杯手冲咖啡',
      '我也刚到静安寺这边，你要不要一起拼桌？',
      '这周末打算去打羽毛球，我们缺一位双打搭子',
      '刚刚在广场看到你的帖子，觉得那家书店很不错',
      '晚上有空吗？方便的话可以在公园门口碰头',
    ]
    for (const text of cases) {
      expect(containsLinkOrContact(text), text).toBe(false)
    }
  })

  it('时间 / 金额 / 距离 / 门牌 / 年份日期 / 正常短数字不误杀', () => {
    const cases = [
      '下午3点在200米处集合',
      'AA制35元，现场扫门店码就行',
      '985大学南门对面那家咖啡馆',
      '2026-11-25 晚上7点半见面',
      '2026.11.25 下午2点有空',
      '我在3号楼205室门口等你，大概15分钟到',
      '带了2瓶水，一共花了18.5元',
      '取餐码 123456 在前台拿',
      '大约跑 5000 米，配速 6.15',
    ]
    for (const text of cases) {
      expect(containsLinkOrContact(text), text).toBe(false)
    }
  })

  it('提及平台词但无联系方式、常见英文词或粉丝数不误杀', () => {
    const cases = [
      '我们线下见面再决定要不要加微信吧',
      '能加个微信吗？不方便就在这里说也行',
      '平时不太用QQ和电报',
      '小红书 100万粉丝推荐的那家店',
      '抖音 50万赞的咖啡馆离这里不远',
      '微信上说 thanks',
      'vx: hello',
      'tg: today',
      '今天在看 wxpython 的文档',
    ]
    for (const text of cases) {
      expect(containsLinkOrContact(text), text).toBe(false)
    }
  })

  it('code-v1.1-3 M-1 & M-2 回归：加微信问句、平台+4位以上数量词/年份/金额/距离/独立日期必放', () => {
    const cases = [
      '能加个微信号吗？',
      '加个微信聊',
      '小红书 10000粉丝',
      '抖音 50000赞',
      '微信 2026年',
      '微信 1000米',
      '微信 10.5元',
      '微信 1234',
      '微信 2026-11-25',
    ]
    for (const text of cases) {
      expect(containsLinkOrContact(text), text).toBe(false)
    }
  })

  it('空串、仅不可见字符、非字符串输入安全返回 false', () => {
    expect(containsLinkOrContact('')).toBe(false)
    expect(containsLinkOrContact('   \n\t  ')).toBe(false)
    expect(containsLinkOrContact('\u200B\u200C\u200D\uFEFF')).toBe(false)
    expect(containsLinkOrContact(null as unknown as string)).toBe(false)
    expect(containsLinkOrContact(undefined as unknown as string)).toBe(false)
  })
})

describe('code-v1.1-4 L-1 回归：NUMERIC_ID_RE 与前导日期的微边界', () => {
  it('平台词 + 6 位数量词（粉丝 / 阅读 / 播放等）不误杀', () => {
    for (const text of ['小红书 100000粉丝', '微博 100000阅读', '抖音 100000播放', '小红书 100000 粉丝']) {
      expect(containsLinkOrContact(text), text).toBe(false)
    }
  })

  it('日期在开头时后面的数字串 / 句柄仍被拦截（日期替换不再绕过 ^ 锚定）', () => {
    for (const text of ['微信 2026-11-25 123456', '微信 2026-11-25 abc123', '微信 2026/11/25 123456', '微信2026-11-25 123456']) {
      expect(containsLinkOrContact(text), text).toBe(true)
    }
  })

  it('只有日期、没有其它号码时依旧放行；真实 6 位账号数字串仍拦截', () => {
    for (const text of ['微信 2026-11-25', '周三 2026-11-25 见面', '微信 2026-11-25 到时候见']) {
      expect(containsLinkOrContact(text), text).toBe(false)
    }
    for (const text of ['微信 123456', '加我微信 123456789', '小红书 100000']) {
      expect(containsLinkOrContact(text), text).toBe(true)
    }
  })
})

describe('V1.1-5 顺修回归（code-v1.1-5 L-1 / L-2）', () => {
  it('L-1：数字号后面隔着空格再跟数字 + 量词（「qq 12345 6个」）仍拦截；「100000粉丝」仍放行', () => {
    expect(containsLinkOrContact('qq 12345 6个')).toBe(true)
    for (const text of ['小红书 100000粉丝', '微博 100000 粉丝']) {
      expect(containsLinkOrContact(text), text).toBe(false)
    }
  })

  it('L-2：带日期的正常句子（「qq 2026-11-25 coffee」）放行；日期后的数字串仍拦截', () => {
    expect(containsLinkOrContact('qq 2026-11-25 coffee')).toBe(false)
    expect(containsLinkOrContact('微信 2026-11-25 123456')).toBe(true)
  })
})
