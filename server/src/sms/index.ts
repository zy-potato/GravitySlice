/**
 * V1.3-5 短信验证码投递模块（阿里云号码认证服务 Dypns · 短信认证）。
 *
 * 设计说明（LEARNING §2）：
 * 1. 只负责“把验证码送到手机”，不负责生成与核验。方案 B（local_code）下验证码由项目用 crypto 随机生成，
 *    哈希、5 分钟过期、错 5 次锁定、一次性消费、发送频率限制全部复用邮箱同一套 Redis Lua 链路，
 *    阿里云只接收 templateParam 里的具体验证码并下发，不会、也不能替我们核验它。
 * 2. 方案 A（阿里托管生成 + CheckSmsVerifyCode 核验）目前只在文档里预留，不接线；
 *    若方案 B 真机验证不通过再启用，见 docs/data/v1.3-5-sms-login.md。
 * 3. 外网调用必带整体超时（Promise.race），避免阿里云慢响应拖死 Fastify worker。
 * 4. 隐私：日志与错误只记 阿里 code / requestId / 脱敏后的 message，绝不写手机号、验证码、AccessKey；
 *    对外统一抛 DataError('unavailable')，不透出上游细节。
 * 5. 阿里 SDK 动态 import：仅 local_code 模式才加载，off / mock / 单测不引入这个体积较大的依赖。
 */
import { randomUUID } from 'node:crypto'
import type { AuthCodePurpose } from '@/data/constants'
import { DataError } from '@/data/errors'

import type { ServerConfig } from '../config'

export interface SmsSender {
  /** to 为已规整的 11 位大陆手机号；code 为项目生成的 6 位验证码 */
  sendOtpSms(to: string, code: string, purpose: AuthCodePurpose): Promise<void>
}

/** 阿里云 SendSmsVerifyCode 响应体里我们关心的字段（SDK 类型的最小子集，便于测试 mock） */
export interface AliSendResult {
  body?: {
    code?: string
    message?: string
    success?: boolean
    requestId?: string
    model?: { bizId?: string; outId?: string; requestId?: string }
  }
}

/** 最小客户端抽象：真实实现包一层阿里云 SDK，单测里注入假实现 */
export interface AliSmsClient {
  sendSmsVerifyCode(params: {
    phoneNumber: string
    signName: string
    templateCode: string
    templateParam: string
    schemeName?: string
    outId: string
  }): Promise<AliSendResult>
}

type SmsLogger = {
  info?: (obj: Record<string, unknown>, msg: string) => void
  warn?: (obj: Record<string, unknown>, msg: string) => void
}

/** 抹掉 message 里可能出现的 11 位手机号，防止上游报错文案把号码带进日志 */
function scrubMessage(message: string | undefined): string {
  return (message ?? '').replace(/\d{11}/g, '***').slice(0, 120)
}

export type SmsConfig = Pick<
  ServerConfig,
  | 'smsMode'
  | 'aliAccessKeyId'
  | 'aliAccessKeySecret'
  | 'aliSmsSignName'
  | 'aliSmsTemplateCode'
  | 'aliSmsCodeParam'
  | 'aliSmsMinParam'
  | 'aliSmsSchemeName'
  | 'aliSmsEndpoint'
  | 'smsTimeoutMs'
>

/** 校验 local_code 模式必需的阿里云配置；缺项时启动即报错，比上线后用户收不到短信更早暴露 */
export function assertAliSmsConfig(config: SmsConfig): void {
  const missing: string[] = []
  if (!config.aliAccessKeyId) missing.push('ALIBABA_CLOUD_ACCESS_KEY_ID')
  if (!config.aliAccessKeySecret) missing.push('ALIBABA_CLOUD_ACCESS_KEY_SECRET')
  if (!config.aliSmsSignName) missing.push('ALI_SMS_SIGN_NAME')
  if (!config.aliSmsTemplateCode) missing.push('ALI_SMS_TEMPLATE_CODE')
  if (missing.length > 0) {
    throw new Error(`SMS_MODE=local_code 缺少配置：${missing.join(', ')}`)
  }
}

/** 构造模板变量 JSON：验证码变量名与有效期变量名都以控制台赠送模板为准 */
export function buildTemplateParam(config: SmsConfig, code: string): string {
  const param: Record<string, string> = { [config.aliSmsCodeParam]: code }
  if (config.aliSmsMinParam) param[config.aliSmsMinParam] = '5'
  return JSON.stringify(param)
}

type Ctor = new (...args: never[]) => unknown

/**
 * 阿里云 SDK 是 CommonJS（`exports.default = Client` + 具名导出）。原生 ESM 动态 import 时，
 * `mod.default` 是整个 module.exports，类在 `mod.default.default`；tsx / 打包器的 interop 又会把类直接放在
 * `mod.default`。2026-12-03 线上 `Dypns is not a constructor` 即因生产走原生 ESM（esbuild --packages=external），
 * 这里兼容两种形态并找不到时明确报错。
 */
export function resolveSdkClass<T extends Ctor>(mod: unknown, name: string): T {
  const m = mod as Record<string, unknown> & { default?: Record<string, unknown> & { default?: unknown } }
  const candidates = name === 'default' ? [m.default?.default, m.default] : [m[name], m.default?.[name]]
  const found = candidates.find((item) => typeof item === 'function')
  if (!found) throw new Error(`Aliyun SDK export not found: ${name}`)
  return found as T
}

/** 真实阿里云客户端（动态加载 SDK） */
export async function createAliyunClient(config: SmsConfig): Promise<AliSmsClient> {
  const [dypnsMod, openapiMod] = await Promise.all([
    import('@alicloud/dypnsapi20170525'),
    import('@alicloud/openapi-client'),
  ])
  type DypnsCtor = typeof import('@alicloud/dypnsapi20170525').default
  type ReqCtor = typeof import('@alicloud/dypnsapi20170525').SendSmsVerifyCodeRequest
  type ConfigCtor = typeof import('@alicloud/openapi-client').Config
  const Dypns = resolveSdkClass<DypnsCtor>(dypnsMod, 'default')
  const SendSmsVerifyCodeRequest = resolveSdkClass<ReqCtor>(dypnsMod, 'SendSmsVerifyCodeRequest')
  const Config = resolveSdkClass<ConfigCtor>(openapiMod, 'Config')
  const client = new Dypns(
    new Config({
      accessKeyId: config.aliAccessKeyId,
      accessKeySecret: config.aliAccessKeySecret,
      endpoint: config.aliSmsEndpoint,
    }),
  )
  return {
    async sendSmsVerifyCode(params) {
      const req = new SendSmsVerifyCodeRequest({
        phoneNumber: params.phoneNumber,
        countryCode: '86',
        signName: params.signName,
        templateCode: params.templateCode,
        templateParam: params.templateParam,
        outId: params.outId,
        ...(params.schemeName ? { schemeName: params.schemeName } : {}),
      })
      return (await client.sendSmsVerifyCode(req)) as AliSendResult
    },
  }
}

/**
 * 方案 B：项目生成验证码，通过阿里云下发。
 * clientFactory 仅供测试注入，生产走动态加载的真实 SDK。
 */
export function createAliyunLocalCodeSender(
  config: SmsConfig,
  logger?: SmsLogger,
  clientFactory: (cfg: SmsConfig) => Promise<AliSmsClient> = createAliyunClient,
): SmsSender {
  let clientPromise: Promise<AliSmsClient> | null = null
  const getClient = (): Promise<AliSmsClient> => {
    clientPromise ??= clientFactory(config).catch((err: unknown) => {
      clientPromise = null // 加载失败不缓存，下次请求可重试
      throw err
    })
    return clientPromise
  }

  return {
    async sendOtpSms(to, code): Promise<void> {
      let timer: NodeJS.Timeout | undefined
      try {
        const client = await getClient()
        const result = await Promise.race<AliSendResult>([
          client.sendSmsVerifyCode({
            phoneNumber: to,
            signName: config.aliSmsSignName,
            templateCode: config.aliSmsTemplateCode,
            templateParam: buildTemplateParam(config, code),
            ...(config.aliSmsSchemeName ? { schemeName: config.aliSmsSchemeName } : {}),
            outId: randomUUID(),
          }),
          new Promise<never>((_, reject) => {
            timer = setTimeout(() => reject(new Error('SMS_TIMEOUT')), config.smsTimeoutMs)
          }),
        ])
        const body = result.body
        if (body?.code !== 'OK' || body.success === false) {
          // 真机验证阶段需要这条日志来记录失败原因（docs/data/v1.3-5-sms-login.md）
          logger?.warn?.(
            { aliCode: body?.code ?? 'UNKNOWN', aliMessage: scrubMessage(body?.message), requestId: body?.requestId ?? null },
            'SMS OTP dispatch rejected by Aliyun',
          )
          throw new DataError('验证码发送失败，请稍后重试', 'unavailable')
        }
      } catch (err: unknown) {
        if (err instanceof DataError) throw err
        const e = err as { code?: string; message?: string; data?: { RequestId?: string } }
        logger?.warn?.(
          {
            smsError: e?.code ?? (e?.message === 'SMS_TIMEOUT' ? 'TIMEOUT' : 'UNKNOWN'),
            aliMessage: e?.message === 'SMS_TIMEOUT' ? undefined : scrubMessage(e?.message),
            requestId: e?.data?.RequestId ?? null,
          },
          'SMS OTP dispatch failed',
        )
        throw new DataError('验证码发送失败，请稍后重试', 'unavailable')
      } finally {
        if (timer) clearTimeout(timer)
      }
    },
  }
}

/** 开发用：不外发，只把验证码写进本地日志（生产由 config 拒绝 mock），相当于手机号版 Mailpit */
export function createMockSmsSender(logger?: SmsLogger): SmsSender {
  return {
    async sendOtpSms(to, code, purpose): Promise<void> {
      logger?.info?.({ phoneTail: to.slice(-4), purpose, code }, 'SMS_MOCK dispatch (dev only)')
    },
  }
}

/** off 模式返回 undefined，调用方保持原有 not_implemented 行为 */
export function createSmsSender(config: SmsConfig, logger?: SmsLogger): SmsSender | undefined {
  if (config.smsMode === 'mock') return createMockSmsSender(logger)
  if (config.smsMode === 'local_code') {
    assertAliSmsConfig(config)
    return createAliyunLocalCodeSender(config, logger)
  }
  return undefined
}
