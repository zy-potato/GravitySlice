import { describe, expect, it } from 'vitest'

import { loadConfig } from '../../server/src/config'
import {
  createSentryReporter,
  parseSentryDsn,
  scrubSensitiveText,
  scrubTelemetryRecord,
  stripQueryFromRoute,
} from '../../server/src/observability/sentry'
import { buildPublicCdnUrlFromBase } from '../../server/src/storage/s3'

describe('V1.3-2 Sentry observability & PII scrubbing unit tests', () => {
  it('parses valid Sentry DSNs and rejects malformed ones', () => {
    expect(parseSentryDsn('https://abc123@o456.ingest.sentry.io/789012')).toEqual({
      endpointUrl: 'https://o456.ingest.sentry.io/api/789012/envelope/',
      publicKey: 'abc123',
      projectId: '789012',
      host: 'o456.ingest.sentry.io',
    })
    expect(parseSentryDsn('https://pub@sentry.internal/sub/42')).toEqual({
      endpointUrl: 'https://sentry.internal/sub/api/42/envelope/',
      publicKey: 'pub',
      projectId: '42',
      host: 'sentry.internal',
    })
    expect(parseSentryDsn('')).toBeNull()
    expect(parseSentryDsn('ftp://abc@host/123')).toBeNull()
    expect(parseSentryDsn('https://host/not-a-number')).toBeNull()
  })

  it('scrubs coordinates, phones, emails, bearer tokens, and sensitive keys recursively', () => {
    const rawText = 'Bearer eyJabc.def contact alice@example.com phone 13812345678 at 31.23041, 121.47370'
    const scrubbed = scrubSensitiveText(rawText)
    expect(scrubbed).not.toContain('eyJabc')
    expect(scrubbed).not.toContain('alice@example.com')
    expect(scrubbed).not.toContain('13812345678')
    expect(scrubbed).not.toContain('31.23041')
    expect(scrubbed).not.toContain('121.47370')
    expect(scrubbed).toContain('[REDACTED]')
    expect(scrubbed).toContain('[REDACTED_EMAIL]')
    expect(scrubbed).toContain('[REDACTED_PHONE]')
    expect(scrubbed).toContain('[REDACTED_COORD]')

    const rec = scrubTelemetryRecord({
      route: '/plaza',
      lat: 31.2304,
      lng: 121.4737,
      user_lat: 31.2304,
      access_token: 'tok-xyz',
      client_ip: '203.0.113.5',
      cookie: 'gs_session=secret',
      deep: { a: { b: { c: { d: { e: { secret: 'must-truncate' } } } } } },
      nested: {
        authorization: 'Bearer xyz',
        phone: '13900001111',
        message: 'err at 39.90421 with bob@test.cn Basic Zm9vOmJhcg== gs_session=abc123 /p?token=zzz',
      },
    }) as Record<string, unknown>

    expect(rec.route).toBe('/plaza')
    expect(rec.lat).toBe('[REDACTED]')
    expect(rec.lng).toBe('[REDACTED]')
    expect(rec.user_lat).toBe('[REDACTED]')
    expect(rec.access_token).toBe('[REDACTED]')
    expect(rec.client_ip).toBe('[REDACTED]')
    expect(rec.cookie).toBe('[REDACTED]')
    expect(JSON.stringify(rec.deep)).not.toContain('must-truncate')
    expect(JSON.stringify(rec.deep)).toContain('[TRUNCATED]')
    const nested = rec.nested as Record<string, unknown>
    expect(nested.authorization).toBe('[REDACTED]')
    expect(nested.phone).toBe('[REDACTED]')
    expect(String(nested.message)).not.toContain('39.90421')
    expect(String(nested.message)).not.toContain('bob@test.cn')
    expect(String(nested.message)).not.toContain('Zm9vOmJhcg==')
    expect(String(nested.message)).not.toContain('abc123')
    expect(String(nested.message)).not.toContain('token=zzz')
  })

  it('strips query parameters and fragments from route paths', () => {
    expect(stripQueryFromRoute('/plaza/posts/123?token=abc&lat=31.2304#top')).toBe('/plaza/posts/123')
    expect(stripQueryFromRoute(undefined)).toBe('/')
  })

  it('sends scrubbed Sentry envelopes and enforces 20/min token bucket', async () => {
    const sent: Array<{ url: string; headers: Record<string, string>; body: string }> = []
    let nowMs = 1_700_000_000_000
    const cfg = loadConfig({
      nodeEnv: 'test',
      sentryDsn: 'https://pubkey99@sentry.example.test/999',
      sentryEnv: 'staging',
      sentryRelease: '1.3.2',
    })
    const reporter = createSentryReporter({
      config: cfg,
      now: () => nowMs,
      fetchImpl: (async (input: string | URL | Request, init?: RequestInit) => {
        sent.push({
          url: String(input),
          headers: (init?.headers ?? {}) as Record<string, string>,
          body: String(init?.body ?? ''),
        })
        return new Response('', { status: 200 })
      }) as typeof fetch,
    })

    expect(reporter.enabled).toBe(true)
    const ok = await reporter.captureClientError({
      message: 'Unhandled rejection for alice@example.com at 31.23041',
      stack: 'TypeError: fail at /app.js:10',
      route: '/plaza?invite=SECRET',
      release: '1.3.2',
    })
    expect(ok).toBe(true)
    expect(sent).toHaveLength(1)
    expect(sent[0]!.url).toBe('https://sentry.example.test/api/999/envelope/')
    expect(sent[0]!.headers['x-sentry-auth']).toContain('sentry_key=pubkey99')
    expect(sent[0]!.body).not.toContain('alice@example.com')
    expect(sent[0]!.body).not.toContain('31.23041')
    expect(sent[0]!.body).not.toContain('invite=SECRET')

    // 触发 20/min 令牌桶上限（已发 1 条，再发 25 条应仅再放行 19 条）
    for (let i = 0; i < 25; i += 1) {
      await reporter.captureClientError({ message: `burst-${i}`, route: '/plaza' })
    }
    expect(sent).toHaveLength(20)

    // 推进 61 秒后令牌桶恢复
    nowMs += 61_000
    const afterCooldown = await reporter.captureClientError({ message: 'after-cooldown', route: '/plaza' })
    expect(afterCooldown).toBe(true)
    expect(sent).toHaveLength(21)
  })
})

describe('V1.3-2 S3 public CDN URL allowlist guard', () => {
  const base = 'https://cdn.gravityslice.test/'

  it('allows only attached public post image and post video prefixes', () => {
    expect(buildPublicCdnUrlFromBase(base, 'posts/abc_main.webp')).toBe('https://cdn.gravityslice.test/posts/abc_main.webp')
    expect(buildPublicCdnUrlFromBase(base, '/videos/xyz.mp4')).toBe('https://cdn.gravityslice.test/videos/xyz.mp4')
  })

  it('strictly blocks private chat media, staging objects, path traversal, and empty base', () => {
    expect(buildPublicCdnUrlFromBase('', 'posts/abc.webp')).toBeNull()
    expect(buildPublicCdnUrlFromBase(base, 'chat_media/secret.webp')).toBeNull()
    expect(buildPublicCdnUrlFromBase(base, 'chat_videos/secret.mp4')).toBeNull()
    expect(buildPublicCdnUrlFromBase(base, 'chat/secret.webp')).toBeNull()
    expect(buildPublicCdnUrlFromBase(base, 'staging/raw.jpg')).toBeNull()
    expect(buildPublicCdnUrlFromBase(base, 'posts/../chat_media/secret.webp')).toBeNull()
    expect(buildPublicCdnUrlFromBase(base, 'posts\\..\\chat_media\\secret.webp')).toBeNull()
    expect(buildPublicCdnUrlFromBase(base, 'posts/%2e%2e/chat_media/secret.webp')).toBeNull()
    expect(buildPublicCdnUrlFromBase(base, 'posts/a.webp?sig=1')).toBeNull()
    expect(buildPublicCdnUrlFromBase(base, 'posts/a.webp#frag')).toBeNull()
  })
})
