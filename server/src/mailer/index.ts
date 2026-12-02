/**
 * 生产与本机统一 SMTP 验证码发信模块（V1.2-1 / V1.3-1 升级）。
 *
 * 设计说明（LEARNING §2）：
 * 1. 三档传输兼容：
 *    - 生产 SMTPS（如 Resend smtp.resend.com:465）：smtpSecure=true → secure:true + requireTLS:true + auth；
 *    - 587 STARTTLS：smtpSecure=false 且配置了 smtpUser → secure:false + requireTLS:true + auth；
 *    - 本机 Mailpit（1025 无 TLS 无认证）：smtpSecure=false 且无 smtpUser → secure:false + ignoreTLS:true。
 * 2. 强制配置 connectionTimeout / greetingTimeout / socketTimeout，防止上游 SMTP 网络抖动长期挂住 Node 事件循环。
 * 3. 错误脱敏：绝不把收件人邮箱、验证码、SMTP_PASS 写入错误消息或日志，统一收敛为 DataError('unavailable')。
 */
import nodemailer from 'nodemailer'
import type SMTPTransport from 'nodemailer/lib/smtp-transport'
import type { AuthCodePurpose } from '@/data/constants'
import { DataError } from '@/data/errors'
import type { ActiveAuthProvider } from '@/lib/auth'

import type { ServerConfig } from '../config'

export interface OtpDispatchPayload {
  purpose: AuthCodePurpose
  provider: ActiveAuthProvider
  target: string
  maskedTarget: string
  code: string
  expiresAt: string
}

export type OtpObserver = (payload: OtpDispatchPayload) => void | Promise<void>

export interface Mailer {
  sendOtpEmail(to: string, code: string, purpose: AuthCodePurpose): Promise<void>
  close(): void
}

const PURPOSE_LABEL: Record<AuthCodePurpose, string> = {
  login_or_register: '登录或注册引力切片',
  upgrade: '升级正式账号',
  bind: '绑定邮箱',
  rebind_verify_old: '验证当前邮箱以换绑',
  rebind_bind_new: '换绑新邮箱',
  unbind: '解绑邮箱',
  delete_account: '注销账号确认',
  set_password: '设置登录密码',
  change_password: '修改登录密码',
  reset_password: '找回并重置登录密码',
}

export function buildSmtpTransportOptions(
  config: Pick<ServerConfig, 'smtpHost' | 'smtpPort' | 'smtpSecure' | 'smtpUser' | 'smtpPass' | 'smtpTimeoutMs'>,
): SMTPTransport.Options {
  const hasAuth = Boolean(config.smtpUser)
  const base: SMTPTransport.Options = {
    host: config.smtpHost,
    port: config.smtpPort,
    secure: config.smtpSecure,
    connectionTimeout: config.smtpTimeoutMs,
    greetingTimeout: config.smtpTimeoutMs,
    socketTimeout: config.smtpTimeoutMs,
    ...(hasAuth
      ? {
          auth: {
            user: config.smtpUser,
            pass: config.smtpPass,
          },
        }
      : {}),
  }

  if (config.smtpSecure) {
    return {
      ...base,
      requireTLS: true,
    }
  }
  if (hasAuth) {
    return {
      ...base,
      requireTLS: true,
    }
  }
  return {
    ...base,
    ignoreTLS: true,
  }
}

export function createMailer(
  config: ServerConfig,
  logger?: { warn?: (obj: Record<string, unknown>, msg: string) => void },
): Mailer {
  const transporter = nodemailer.createTransport(buildSmtpTransportOptions(config))

  return {
    async sendOtpEmail(to: string, code: string, purpose: AuthCodePurpose): Promise<void> {
      const label = PURPOSE_LABEL[purpose] ?? '账号验证'
      try {
        await transporter.sendMail({
          from: config.smtpFrom,
          to,
          subject: `【引力切片】${label}验证码：${code}`,
          text: `你的${label}验证码是：${code}\n验证码 5 分钟内有效，请勿泄露给他人。`,
        })
      } catch (err: unknown) {
        const e = err as { code?: string; responseCode?: number }
        // 严禁记录收件人邮箱、验证码与 SMTP_PASS，只记错误码与响应码便于排障
        logger?.warn?.(
          { smtpCode: e?.code ?? 'UNKNOWN', smtpResponseCode: e?.responseCode ?? null },
          'SMTP OTP dispatch failed',
        )
        throw new DataError('验证码发送失败，请稍后重试', 'unavailable')
      }
    },
    close(): void {
      transporter.close()
    },
  }
}
