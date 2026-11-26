import crypto from 'node:crypto'
import { type Algorithm, hash as argon2Hash, verify as argon2Verify } from '@node-rs/argon2'
import { verifyPassword as verifyLegacyPbkdf2 } from '@/lib/password'

/** 适配 2C2G 容器的 Argon2id 参数（DATA §41.3）；Algorithm.Argon2id = 2（verbatimModuleSyntax 下避免直接引用 const enum） */
const ARGON2_OPTIONS = {
  algorithm: 2 as Algorithm,
  memoryCost: 19456,
  timeCost: 2,
  parallelism: 1,
} as const

let dummyHashPromise: Promise<string> | null = null

export function initPasswordSecurity(): Promise<string> {
  if (!dummyHashPromise) {
    dummyHashPromise = argon2Hash(`gs-placeholder-${crypto.randomUUID()}`, ARGON2_OPTIONS)
  }
  return dummyHashPromise
}

export async function hashPasswordArgon2(password: string): Promise<string> {
  return argon2Hash(password, ARGON2_OPTIONS)
}

export async function verifyPasswordWithUpgrade(
  password: string,
  stored: string | null,
): Promise<{ matched: boolean; needsRehash: boolean }> {
  const dummyHash = await initPasswordSecurity()
  if (typeof stored !== 'string' || !stored) {
    await argon2Verify(dummyHash, password).catch(() => false)
    return { matched: false, needsRehash: false }
  }
  if (stored.startsWith('$argon2id$')) {
    const matched = await argon2Verify(stored, password).catch(() => false)
    return { matched, needsRehash: false }
  }
  if (stored.startsWith('pbkdf2-sha256$')) {
    const matched = verifyLegacyPbkdf2(password, stored)
    return { matched, needsRehash: matched }
  }
  await argon2Verify(dummyHash, password).catch(() => false)
  return { matched: false, needsRehash: false }
}
