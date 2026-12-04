import { isIP } from 'node:net'

/**
 * V1.3-6b（收口 code-v1.3-5 / code-v1.3-6b M-1）：限频用的 IP 分桶。
 *
 * - IPv4 原样返回（与旧键 `xxx:${ip}` 完全一致，升级不重置现有限频窗口）；
 * - IPv4 映射地址（`::ffff:1.2.3.4` 及其十六进制写法）还原为 IPv4，避免同一客户端因双栈监听落进两个桶；
 * - 其余 IPv6 截取 /64 前缀：运营商通常给一个用户整段 /64，按单地址计数时攻击者可在段内无限轮换绕过单 IP 限额；
 * - 空值返回 'unknown'（沿用旧口径 `clientIp || 'unknown'`）。
 *
 * 返回值只用作 HMAC 输入，调用方不得把它直接写进 Redis 键或日志（红线：不落明文 IP）。
 */
export function ipBucket(raw: string | null | undefined): string {
  let ip = typeof raw === 'string' ? raw.trim() : ''
  if (!ip) return 'unknown'
  if (ip.startsWith('[') && ip.endsWith(']')) ip = ip.slice(1, -1)
  const zone = ip.indexOf('%')
  if (zone >= 0) ip = ip.slice(0, zone)

  const family = isIP(ip)
  if (family === 4) return ip
  if (family !== 6) return ip

  const hextets = expandIpv6(ip.toLowerCase())
  if (!hextets) return ip.toLowerCase()
  // ::ffff:0:0/96 IPv4 映射段
  if (hextets.slice(0, 5).every((h) => h === 0) && hextets[5] === 0xffff) {
    const hi = hextets[6]!
    const lo = hextets[7]!
    return `${hi >> 8}.${hi & 0xff}.${lo >> 8}.${lo & 0xff}`
  }
  return `${hextets
    .slice(0, 4)
    .map((h) => h.toString(16))
    .join(':')}::/64`
}

/** 展开为 8 个 16 位整数；末段可为点分 IPv4（占 2 个 hextet）。输入已由 isIP 校验合法 */
function expandIpv6(ip: string): number[] | null {
  const toParts = (segment: string): number[] | null => {
    if (!segment) return []
    const out: number[] = []
    for (const part of segment.split(':')) {
      if (part.includes('.')) {
        const octets = part.split('.').map((n) => Number(n))
        if (octets.length !== 4 || octets.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null
        out.push((octets[0]! << 8) | octets[1]!, (octets[2]! << 8) | octets[3]!)
      } else {
        const value = Number.parseInt(part, 16)
        if (!Number.isFinite(value)) return null
        out.push(value)
      }
    }
    return out
  }

  const doubleColon = ip.indexOf('::')
  if (doubleColon < 0) {
    const parts = toParts(ip)
    return parts && parts.length === 8 ? parts : null
  }
  const head = toParts(ip.slice(0, doubleColon))
  const tail = toParts(ip.slice(doubleColon + 2))
  if (!head || !tail) return null
  const missing = 8 - head.length - tail.length
  if (missing < 0) return null
  return [...head, ...new Array<number>(missing).fill(0), ...tail]
}
