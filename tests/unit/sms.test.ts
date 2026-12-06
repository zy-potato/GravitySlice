/**
 * V1.3-5 短信验证码通道单测（方案 B：项目生成验证码，阿里云只负责下发）。
 * 全程 mock 阿里云客户端，不依赖外网、不需要 AccessKey。
 */
import { describe, expect, it, vi } from 'vitest'

import { DataError } from '@/data/errors'

import { loadConfig } from '../../server/src/config'
import {
  assertAliSmsConfig,
  buildTemplateParam,
  createAliyunLocalCodeSender,
  createSmsSender,
  resolveSdkClass,
  type AliSmsClient,
  type SmsConfig,
} from '../../server/src/sms'

function smsConfig(overrides: Partial<SmsConfig> = {}): SmsConfig {
  return {
    smsMode: 'local_code',
    aliAccessKeyId: 'AK_TEST',
    aliAccessKeySecret: 'SK_TEST',
    aliSmsSignName: '测试签名',
    aliSmsTemplateCode: 'SMS_TEST_001',
    aliSmsCodeParam: 'code',
    aliSmsMinParam: '',
    aliSmsSchemeName: '',
    aliSmsEndpoint: 'dypnsapi.aliyuncs.com',
    smsTimeoutMs: 1000,
    ...overrides,
  }
}

function logSink() {
  const logs: Array<{ obj: Record<string, unknown>; msg: string }> = []
  return {
    logs,
    logger: {
      info: (obj: Record<string, unknown>, msg: string) => logs.push({ obj, msg }),
      warn: (obj: Record<string, unknown>, msg: string) => logs.push({ obj, msg }),
    },
  }
}

async function catchError(p: Promise<unknown>): Promise<DataError> {
  try {
    await p
  } catch (err) {
    expect(err).toBeInstanceOf(DataError)
    return err as DataError
  }
  throw new Error('预期 reject DataError')
}

describe('resolveSdkClass（CommonJS SDK 的 ESM interop，2026-12-03 线上 Dypns is not a constructor 回归）', () => {
  class Client {}
  class Req {}

  it('原生 Node ESM 形态：default 是 module.exports，类在 default.default，具名导出同时在顶层与 default 上', () => {
    const nativeEsm = { SendSmsVerifyCodeRequest: Req, default: { default: Client, SendSmsVerifyCodeRequest: Req } }
    expect(resolveSdkClass(nativeEsm, 'default')).toBe(Client)
    expect(resolveSdkClass(nativeEsm, 'SendSmsVerifyCodeRequest')).toBe(Req)
  })

  it('tsx / 打包器 interop 形态：default 直接是类', () => {
    const interop = { default: Client, SendSmsVerifyCodeRequest: Req }
    expect(resolveSdkClass(interop, 'default')).toBe(Client)
    expect(resolveSdkClass(interop, 'SendSmsVerifyCodeRequest')).toBe(Req)
  })

  it('找不到导出时明确报错', () => {
    expect(() => resolveSdkClass({}, 'default')).toThrow(/export not found: default/)
  })
})

describe('buildTemplateParam', () => {
  it('验证码变量名可配置，有效期变量按需附带', () => {
    expect(JSON.parse(buildTemplateParam(smsConfig(), '482913'))).toEqual({ code: '482913' })
    expect(
      JSON.parse(buildTemplateParam(smsConfig({ aliSmsCodeParam: 'verifyCode', aliSmsMinParam: 'min' }), '482913')),
    ).toEqual({ verifyCode: '482913', min: '5' })
  })
})

describe('createAliyunLocalCodeSender（方案 B）', () => {
  it('把项目生成的验证码原样放进 templateParam，并带上签名与模板', async () => {
    const send = vi.fn<AliSmsClient['sendSmsVerifyCode']>(async () => ({ body: { code: 'OK', success: true } }))
    const sender = createAliyunLocalCodeSender(smsConfig(), undefined, async () => ({ sendSmsVerifyCode: send }))
    await sender.sendOtpSms('13800138000', '482913', 'login_or_register')
    expect(send).toHaveBeenCalledTimes(1)
    const params = send.mock.calls[0]![0]
    expect(params.phoneNumber).toBe('13800138000')
    expect(params.signName).toBe('测试签名')
    expect(params.templateCode).toBe('SMS_TEST_001')
    expect(JSON.parse(params.templateParam)).toEqual({ code: '482913' })
    expect(params.schemeName).toBeUndefined()
    expect(params.outId).toMatch(/^[0-9a-f-]{36}$/)
  })

  it('阿里云业务错误：对外只抛 unavailable，日志记 aliCode 但不含手机号 / 验证码 / AccessKey', async () => {
    const { logs, logger } = logSink()
    const sender = createAliyunLocalCodeSender(
      smsConfig(),
      logger,
      async () => ({
        sendSmsVerifyCode: async () => ({
          body: { code: 'isv.BUSINESS_LIMIT_CONTROL', message: '号码13800138000触发流控', requestId: 'REQ-1' },
        }),
      }),
    )
    const err = await catchError(sender.sendOtpSms('13800138000', '482913', 'login_or_register'))
    expect(err.code).toBe('unavailable')
    expect(err.message).not.toContain('13800138000')
    const dump = JSON.stringify(logs)
    expect(dump).toContain('isv.BUSINESS_LIMIT_CONTROL')
    expect(dump).toContain('REQ-1')
    for (const secret of ['13800138000', '482913', 'AK_TEST', 'SK_TEST']) {
      expect(dump).not.toContain(secret)
    }
  })

  it('SDK 抛异常 / 超时：同样收敛为 unavailable 且不泄露细节', async () => {
    const { logs, logger } = logSink()
    const boom = createAliyunLocalCodeSender(
      smsConfig(),
      logger,
      async () => ({
        sendSmsVerifyCode: async () => {
          throw Object.assign(new Error('connect ECONNRESET 13800138000'), { code: 'ECONNRESET' })
        },
      }),
    )
    expect((await catchError(boom.sendOtpSms('13800138000', '482913', 'upgrade'))).code).toBe('unavailable')

    const slow = createAliyunLocalCodeSender(
      smsConfig({ smsTimeoutMs: 20 }),
      logger,
      async () => ({ sendSmsVerifyCode: () => new Promise(() => undefined) }),
    )
    expect((await catchError(slow.sendOtpSms('13800138000', '482913', 'upgrade'))).code).toBe('unavailable')

    const dump = JSON.stringify(logs)
    expect(dump).toContain('ECONNRESET')
    expect(dump).toContain('TIMEOUT')
    expect(dump).not.toContain('13800138000')
    expect(dump).not.toContain('482913')
  })

  it('SDK 加载失败不缓存，下一次请求可重试', async () => {
    let calls = 0
    const factory = vi.fn(async (): Promise<AliSmsClient> => {
      calls += 1
      if (calls === 1) throw new Error('load failed')
      return { sendSmsVerifyCode: async () => ({ body: { code: 'OK' } }) }
    })
    const sender = createAliyunLocalCodeSender(smsConfig(), undefined, factory)
    await catchError(sender.sendOtpSms('13800138000', '482913', 'upgrade'))
    await expect(sender.sendOtpSms('13800138000', '482913', 'upgrade')).resolves.toBeUndefined()
    expect(factory).toHaveBeenCalledTimes(2)
  })
})

describe('createSmsSender / 配置', () => {
  it('off 返回 undefined（保持 not_implemented），mock 返回开发通道', async () => {
    expect(createSmsSender(smsConfig({ smsMode: 'off' }))).toBeUndefined()
    const { logs, logger } = logSink()
    const mock = createSmsSender(smsConfig({ smsMode: 'mock' }), logger)
    await mock!.sendOtpSms('13800138000', '482913', 'upgrade')
    expect(logs).toHaveLength(1)
    expect(JSON.stringify(logs)).not.toContain('13800138000')
  })

  it('local_code 缺配置时启动即报错并列出缺项（不含值）', () => {
    expect(() => assertAliSmsConfig(smsConfig({ aliAccessKeyId: '', aliSmsTemplateCode: '' }))).toThrow(
      /ALIBABA_CLOUD_ACCESS_KEY_ID.*ALI_SMS_TEMPLATE_CODE/,
    )
    expect(() => createSmsSender(smsConfig({ aliSmsSignName: '' }))).toThrow(/ALI_SMS_SIGN_NAME/)
  })

  it('loadConfig：默认 off；mock 仅允许回环来源（生产公网拒绝）；aliyun_verify 方案 A 尚未接线会被拒绝', () => {
    const keep = process.env.SMS_MODE
    try {
      delete process.env.SMS_MODE
      expect(loadConfig({ nodeEnv: 'test' }).smsMode).toBe('off')
      process.env.SMS_MODE = 'local_code'
      expect(loadConfig({ nodeEnv: 'test' }).smsMode).toBe('local_code')
      process.env.SMS_MODE = 'mock'
      expect(loadConfig({ nodeEnv: 'test' }).smsMode).toBe('mock')
      const prodBase = {
        nodeEnv: 'production' as const,
        encKeyHex: '0'.repeat(64),
        authPepper: 'a'.repeat(32),
        otpPepper: 'b'.repeat(32),
        s3AccessKey: 'test-s3-access',
        s3SecretKey: 'test-s3-secret',
      }
      // V1.3-5：生产 + 任一公网来源 → 拒绝启动（线上 https://gravityslice.cn 走这条）
      expect(() => loadConfig({ ...prodBase, allowedOrigins: new Set(['https://gravityslice.cn']) })).toThrow(/only allowed when/)
      expect(() =>
        loadConfig({ ...prodBase, allowedOrigins: new Set(['http://localhost:5173', 'https://gravityslice.cn']) }),
      ).toThrow(/only allowed when/)
      expect(() => loadConfig({ ...prodBase, allowedOrigins: new Set() })).toThrow(/only allowed when/)
      // 本机 Docker 栈（NODE_ENV=production 但只接受回环来源）允许 mock
      expect(
        loadConfig({ ...prodBase, allowedOrigins: new Set(['http://localhost:5173', 'http://127.0.0.1:5199', 'http://[::1]:5173']) })
          .smsMode,
      ).toBe('mock')
      process.env.SMS_MODE = 'aliyun_verify'
      expect(() => loadConfig({ nodeEnv: 'test' })).toThrow(/尚未接线/)
      process.env.SMS_MODE = 'bogus'
      expect(() => loadConfig({ nodeEnv: 'test' })).toThrow(/Unknown SMS_MODE/)
    } finally {
      if (keep === undefined) delete process.env.SMS_MODE
      else process.env.SMS_MODE = keep
    }
  })
})
