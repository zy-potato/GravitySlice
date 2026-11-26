import nodemailer from 'nodemailer'
import type { AuthCodePurpose } from '@/data/constants'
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
  set_password: '设置或修改登录密码',
  password_login: '密码登录二次验证',
}

export function createMailer(config: ServerConfig): Mailer {
  const transporter = nodemailer.createTransport({
    host: config.smtpHost,
    port: config.smtpPort,
    secure: false,
    ignoreTLS: true,
  })

  return {
    async sendOtpEmail(to: string, code: string, purpose: AuthCodePurpose): Promise<void> {
      const label = PURPOSE_LABEL[purpose] ?? '账号验证'
      await transporter.sendMail({
        from: config.smtpFrom,
        to,
        subject: `【引力切片】${label}验证码：${code}`,
        text: `你的${label}验证码是：${code}\n验证码 5 分钟内有效，请勿泄露给他人。`,
      })
    },
    close(): void {
      transporter.close()
    },
  }
}
