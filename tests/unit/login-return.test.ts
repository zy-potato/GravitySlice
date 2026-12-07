import { describe, expect, it } from 'vitest'
import { buildLoginUrl, readLoginHint, readReturnTo, sanitizeReturnTo } from '@/app/login/loginReturn'

describe('V1.4-4 /login 回跳路径安全校验与解析', () => {
  it('保留合法站内相对路径（含 query 与 hash）', () => {
    expect(sanitizeReturnTo('/')).toBe('/')
    expect(sanitizeReturnTo('/plaza')).toBe('/plaza')
    expect(sanitizeReturnTo('/plaza/p-123?comment=c-9#top')).toBe('/plaza/p-123?comment=c-9#top')
    expect(sanitizeReturnTo('/messages?tab=dm&box=requests')).toBe('/messages?tab=dm&box=requests')
  })

  it('拦截外部 URL、协议相对路径、反斜杠、控制字符与 /login 自身循环', () => {
    expect(sanitizeReturnTo('https://evil.example/phish')).toBe('/')
    expect(sanitizeReturnTo('//evil.example/phish')).toBe('/')
    expect(sanitizeReturnTo('/\\evil.example')).toBe('/')
    expect(sanitizeReturnTo('/plaza\r\nSet-Cookie: a=1')).toBe('/')
    expect(sanitizeReturnTo('/login')).toBe('/')
    expect(sanitizeReturnTo('/LOGIN')).toBe('/')
    expect(sanitizeReturnTo('/Login?from=/plaza')).toBe('/')
    expect(sanitizeReturnTo('/login?from=/plaza')).toBe('/')
    expect(sanitizeReturnTo('/login/extra')).toBe('/')
    expect(sanitizeReturnTo('')).toBe('/')
    expect(sanitizeReturnTo(null)).toBe('/')
    expect(sanitizeReturnTo(undefined)).toBe('/')
  })

  it('buildLoginUrl 根路径不拼多余 query，非根路径编码 ?from=', () => {
    expect(buildLoginUrl('/')).toBe('/login')
    expect(buildLoginUrl('/login')).toBe('/login')
    expect(buildLoginUrl('/plaza?tab=city')).toBe('/login?from=%2Fplaza%3Ftab%3Dcity')
  })

  it('readReturnTo 优先 state.from，刷新后回退 ?from=，同样经安全校验', () => {
    expect(readReturnTo('?from=%2Fme', { from: '/plaza' })).toBe('/plaza')
    expect(readReturnTo('?from=%2Fme%2Fsettings', null)).toBe('/me/settings')
    expect(readReturnTo('?from=%2F%2Fevil.com', null)).toBe('/')
    expect(readReturnTo('', { from: 'javascript:alert(1)' })).toBe('/')
  })

  it('readLoginHint 清洗空白并返回提示文案', () => {
    expect(readLoginHint({ hint: ' 登录后就能给帖子同感。 ' })).toBe('登录后就能给帖子同感。')
    expect(readLoginHint({ hint: '   ' })).toBeUndefined()
    expect(readLoginHint(null)).toBeUndefined()
  })
})
