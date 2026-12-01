import crypto from 'node:crypto'
import { type Algorithm, hash as argon2Hash, verify as argon2Verify } from '@node-rs/argon2'
import { verifyPassword as verifyLegacyPbkdf2 } from '@/lib/password'

import type { ServerConfig } from '../config'
import { createSemaphore, type Semaphore } from './semaphore'

/** 适配 2C2G 容器的 Argon2id 参数（19MiB / t=2 / p=1，兼顾抗 GPU 暴力破解与防容器 OOM）；Algorithm.Argon2id = 2（verbatimModuleSyntax 下避免直接引用 const enum） */
const ARGON2_OPTIONS = {
  algorithm: 2 as Algorithm,
  memoryCost: 19456,
  timeCost: 2,
  parallelism: 1,
} as const

const defaultArgon2Semaphore = createSemaphore({
  maxConcurrent: 2,
  maxQueue: 16,
  timeoutMs: 3000,
  busyReason: '登录的人有点多，请稍后再试',
})

/** 按服务端配置构造独立的 Argon2id 并发信号量（每个 buildServer 实例独立持有，便于多实例/测试隔离） */
export function createPasswordSemaphore(
  config: Pick<ServerConfig, 'argon2MaxConcurrency' | 'argon2MaxQueue' | 'argon2QueueTimeoutMs'>,
): Semaphore {
  return createSemaphore({
    maxConcurrent: config.argon2MaxConcurrency,
    maxQueue: config.argon2MaxQueue,
    timeoutMs: config.argon2QueueTimeoutMs,
    busyReason: '登录的人有点多，请稍后再试',
  })
}

let dummyHashPromise: Promise<string> | null = null

/** 进程启动/首次验密预生成虚拟 Argon2id 哈希：账号不存在或未设密时照常执行一次等耗时验密，消除耗时差异防账号枚举 */
export function initPasswordSecurity(): Promise<string> {
  if (!dummyHashPromise) {
    dummyHashPromise = argon2Hash(`gs-placeholder-${crypto.randomUUID()}`, ARGON2_OPTIONS)
  }
  return dummyHashPromise
}

export async function hashPasswordArgon2(password: string, semaphore: Semaphore = defaultArgon2Semaphore): Promise<string> {
  return semaphore.run(() => argon2Hash(password, ARGON2_OPTIONS))
}

/** 校验密码并支持平滑升级：识别到旧 local 期 pbkdf2-sha256 哈希且通过时，返回 needsRehash 由调用方原地升级为 Argon2id */
export async function verifyPasswordWithUpgrade(
  password: string,
  stored: string | null,
  semaphore: Semaphore = defaultArgon2Semaphore,
): Promise<{ matched: boolean; needsRehash: boolean }> {
  const dummyHash = await initPasswordSecurity()
  if (typeof stored !== 'string' || !stored) {
    await semaphore.run(() => argon2Verify(dummyHash, password).catch(() => false))
    return { matched: false, needsRehash: false }
  }
  if (stored.startsWith('$argon2id$')) {
    const matched = await semaphore.run(() => argon2Verify(stored, password).catch(() => false))
    return { matched, needsRehash: false }
  }
  if (stored.startsWith('pbkdf2-sha256$')) {
    const matched = verifyLegacyPbkdf2(password, stored)
    return { matched, needsRehash: matched }
  }
  await semaphore.run(() => argon2Verify(dummyHash, password).catch(() => false))
  return { matched: false, needsRehash: false }
}
