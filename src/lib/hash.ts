/**
 * 纯 TypeScript 同步 UTF-8 SHA-256（FIPS 180-4）。
 * 平台无关：零 node:crypto / Web Crypto / DOM 依赖，可在浏览器、Node、React Native 与小程序同步调用。
 */

const K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
])

/** 字符串 → UTF-8 字节（孤立代理项按 U+FFFD） */
export function utf8Bytes(input: string): Uint8Array {
  const out: number[] = []
  for (let i = 0; i < input.length; i += 1) {
    let cp = input.charCodeAt(i)
    if (cp >= 0xd800 && cp <= 0xdbff) {
      const next = i + 1 < input.length ? input.charCodeAt(i + 1) : 0
      if (next >= 0xdc00 && next <= 0xdfff) {
        cp = ((cp - 0xd800) << 10) + (next - 0xdc00) + 0x10000
        i += 1
      } else {
        cp = 0xfffd
      }
    } else if (cp >= 0xdc00 && cp <= 0xdfff) {
      cp = 0xfffd
    }

    if (cp <= 0x7f) {
      out.push(cp)
    } else if (cp <= 0x7ff) {
      out.push(0xc0 | (cp >> 6), 0x80 | (cp & 0x3f))
    } else if (cp <= 0xffff) {
      out.push(0xe0 | (cp >> 12), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f))
    } else {
      out.push(
        0xf0 | (cp >> 18),
        0x80 | ((cp >> 12) & 0x3f),
        0x80 | ((cp >> 6) & 0x3f),
        0x80 | (cp & 0x3f),
      )
    }
  }
  return new Uint8Array(out)
}

function rotr(x: number, n: number): number {
  return (x >>> n) | (x << (32 - n))
}

const H0 = new Uint32Array([
  0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
])

/**
 * 一次 SHA-256 压缩：state（8 字）就地更新；w 为 64 字工作数组，调用方先填好前 16 字（大端消息块），
 * 本函数只写 w[16..63]，不改 w[0..15]。
 */
function compress(state: Uint32Array, w: Uint32Array): void {
  for (let i = 16; i < 64; i += 1) {
    const w15 = w[i - 15]!
    const w2 = w[i - 2]!
    const s0 = rotr(w15, 7) ^ rotr(w15, 18) ^ (w15 >>> 3)
    const s1 = rotr(w2, 17) ^ rotr(w2, 19) ^ (w2 >>> 10)
    w[i] = (w[i - 16]! + s0 + w[i - 7]! + s1) >>> 0
  }

  let a = state[0]!
  let b = state[1]!
  let c = state[2]!
  let d = state[3]!
  let e = state[4]!
  let f = state[5]!
  let g = state[6]!
  let h = state[7]!

  for (let i = 0; i < 64; i += 1) {
    const s1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)
    const ch = (e & f) ^ (~e & g)
    const temp1 = (h + s1 + ch + K[i]! + w[i]!) >>> 0
    const s0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)
    const maj = (a & b) ^ (a & c) ^ (b & c)
    const temp2 = (s0 + maj) >>> 0

    h = g
    g = f
    f = e
    e = (d + temp1) >>> 0
    d = c
    c = b
    b = a
    a = (temp1 + temp2) >>> 0
  }

  state[0] = (state[0]! + a) >>> 0
  state[1] = (state[1]! + b) >>> 0
  state[2] = (state[2]! + c) >>> 0
  state[3] = (state[3]! + d) >>> 0
  state[4] = (state[4]! + e) >>> 0
  state[5] = (state[5]! + f) >>> 0
  state[6] = (state[6]! + g) >>> 0
  state[7] = (state[7]! + h) >>> 0
}

/**
 * 从已压缩过 prefixLen 字节（64 的倍数）的中间状态继续摘要 msg，按总长 prefixLen + msg.length 补位；
 * 返回新的 8 字状态（不改 initState）。
 */
function digestFrom(initState: Uint32Array, prefixLen: number, msg: Uint8Array): Uint32Array {
  const len = msg.length
  const totalLen = (Math.floor((len + 8) / 64) + 1) * 64
  const padded = new Uint8Array(totalLen)
  padded.set(msg)
  padded[len] = 0x80

  const view = new DataView(padded.buffer)
  const bitLen = (prefixLen + len) * 8
  view.setUint32(totalLen - 8, Math.floor(bitLen / 0x100000000), false)
  view.setUint32(totalLen - 4, bitLen >>> 0, false)

  const state = new Uint32Array(initState)
  const w = new Uint32Array(64)
  for (let offset = 0; offset < totalLen; offset += 64) {
    for (let i = 0; i < 16; i += 1) {
      w[i] = view.getUint32(offset + i * 4, false)
    }
    compress(state, w)
  }
  return state
}

function stateToBytes(state: Uint32Array): Uint8Array {
  const out = new Uint8Array(32)
  for (let i = 0; i < 8; i += 1) {
    const v = state[i]!
    out[i * 4] = v >>> 24
    out[i * 4 + 1] = (v >>> 16) & 0xff
    out[i * 4 + 2] = (v >>> 8) & 0xff
    out[i * 4 + 3] = v & 0xff
  }
  return out
}

/** 计算字符串 UTF-8 字节序列的 SHA-256，返回 64 位小写十六进制字符串 */
export function sha256Hex(input: string): string {
  const state = digestFrom(H0, 0, utf8Bytes(input))
  let out = ''
  for (let i = 0; i < 8; i += 1) out += state[i]!.toString(16).padStart(8, '0')
  return out
}

/** 字节级 SHA-256，返回 32 字节摘要 */
export function sha256Bytes(msg: Uint8Array): Uint8Array {
  return stateToBytes(digestFrom(H0, 0, msg))
}

/** 字节转小写十六进制 */
export function bytesToHex(bytes: Uint8Array): string {
  let out = ''
  for (let i = 0; i < bytes.length; i += 1) out += bytes[i]!.toString(16).padStart(2, '0')
  return out
}

/** HMAC 预计算：密钥规整后分别压缩 ipad / opad 首块，得到内外两个中间状态（RFC 2104） */
function hmacStates(key: Uint8Array): { inner: Uint32Array; outer: Uint32Array } {
  const block = new Uint8Array(64)
  block.set(key.length > 64 ? sha256Bytes(key) : key)
  const w = new Uint32Array(64)
  const inner = new Uint32Array(H0)
  const outer = new Uint32Array(H0)
  for (let i = 0; i < 16; i += 1) {
    const word = ((block[i * 4]! << 24) | (block[i * 4 + 1]! << 16) | (block[i * 4 + 2]! << 8) | block[i * 4 + 3]!) >>> 0
    w[i] = (word ^ 0x36363636) >>> 0
  }
  compress(inner, w)
  for (let i = 0; i < 16; i += 1) {
    const word = ((block[i * 4]! << 24) | (block[i * 4 + 1]! << 16) | (block[i * 4 + 2]! << 8) | block[i * 4 + 3]!) >>> 0
    w[i] = (word ^ 0x5c5c5c5c) >>> 0
  }
  compress(outer, w)
  block.fill(0)
  return { inner, outer }
}

/** 字节级 HMAC-SHA256（RFC 2104），返回 32 字节 */
export function hmacSha256(key: Uint8Array, msg: Uint8Array): Uint8Array {
  const { inner, outer } = hmacStates(key)
  const innerDigest = stateToBytes(digestFrom(inner, 64, msg))
  return stateToBytes(digestFrom(outer, 64, innerDigest))
}

/**
 * PBKDF2-HMAC-SHA256（RFC 8018）。
 * 热循环只在 32 位字数组上做两次压缩（内外各一块，HMAC 首块状态预计算），不分配、不转十六进制。
 */
export function pbkdf2HmacSha256(
  password: Uint8Array,
  salt: Uint8Array,
  iterations: number,
  dkLen: number,
): Uint8Array {
  if (!Number.isInteger(iterations) || iterations < 1) throw new RangeError('PBKDF2 iterations must be >= 1')
  if (!Number.isInteger(dkLen) || dkLen < 1) throw new RangeError('PBKDF2 dkLen must be >= 1')
  const { inner, outer } = hmacStates(password)
  const blocks = Math.ceil(dkLen / 32)
  const out = new Uint8Array(blocks * 32)

  const w = new Uint32Array(64)
  const st = new Uint32Array(8)
  const u = new Uint32Array(8)
  const t = new Uint32Array(8)
  const saltBlock = new Uint8Array(salt.length + 4)
  saltBlock.set(salt)

  for (let block = 1; block <= blocks; block += 1) {
    // U1 = HMAC(P, S || INT(block))
    const n = salt.length
    saltBlock[n] = block >>> 24
    saltBlock[n + 1] = (block >>> 16) & 0xff
    saltBlock[n + 2] = (block >>> 8) & 0xff
    saltBlock[n + 3] = block & 0xff
    const innerFirst = stateToBytes(digestFrom(inner, 64, saltBlock))
    u.set(digestFrom(outer, 64, innerFirst))
    t.set(u)

    // U_j = HMAC(P, U_{j-1})：消息恒为 32 字节，内外各正好一块（64 + 32 字节 = 768 位）
    for (let j = 1; j < iterations; j += 1) {
      st.set(inner)
      w.set(u, 0)
      w[8] = 0x80000000
      w.fill(0, 9, 15)
      w[15] = 768
      compress(st, w)

      u.set(outer)
      w.set(st, 0)
      w[8] = 0x80000000
      w.fill(0, 9, 15)
      w[15] = 768
      compress(u, w)

      for (let k = 0; k < 8; k += 1) t[k] = (t[k]! ^ u[k]!) >>> 0
    }
    out.set(stateToBytes(t), (block - 1) * 32)
  }
  return out.slice(0, dkLen)
}
