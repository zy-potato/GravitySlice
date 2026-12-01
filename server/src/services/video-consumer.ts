/**
 * V1.2-6 C++20 视频 Worker 结果消费者（Redis Stream `${prefix}:results` -> DB 状态同步）。
 *
 * 设计要点（LEARNING §2）：
 * 1. 使用独立的阻塞 Redis 连接，避免 BLOCK 占住共享请求连接池；
 * 2. 至少一次（At-Least-Once）可靠投递：启动后先消费本实例遗留 PEL（`'0'`），空闲超时周期用 `XAUTOCLAIM`
 *    接管闲置 >15s 未 ACK 的结果条目，防止 API 进程重启瞬间的转码完成回执永久滞留在 PEL；
 * 3. `applyVideoResult` 以数据库状态机（`WHERE status IN ('queued','processing')`）做幂等保护，重复回放安全无副作用。
 */
import Redis from 'ioredis'

import type { MediaService, VideoWorkerResult } from './media.service'

export interface VideoResultConsumerHandle {
  stop: () => Promise<void>
}

const CLAIM_IDLE_MS = 15_000

export function startVideoResultConsumer(deps: {
  redisUrl: string
  streamPrefix: string
  mediaService: MediaService
  logger?: { warn: (obj: Record<string, unknown>, msg: string) => void }
}): VideoResultConsumerHandle {
  const resultsStream = `${deps.streamPrefix}:results`
  const groupName = 'api-results'
  const consumerName = `api-${process.pid}`
  const client = new Redis(deps.redisUrl, { lazyConnect: true, maxRetriesPerRequest: null })

  let stopped = false

  const parseFields = (flat: string[]): Record<string, string> => {
    const out: Record<string, string> = {}
    for (let i = 0; i + 1 < flat.length; i += 2) {
      out[flat[i]!] = flat[i + 1] ?? ''
    }
    return out
  }

  const processEntry = async (id: string, fields: Record<string, string>) => {
    const statusRaw = fields.status
    if (fields.media_id && (statusRaw === 'processing' || statusRaw === 'ready' || statusRaw === 'failed')) {
      const payload: VideoWorkerResult = {
        mediaId: fields.media_id,
        status: statusRaw,
        objectKey: fields.object_key || null,
        posterKey: fields.poster_key || null,
        width: Number(fields.width || 0),
        height: Number(fields.height || 0),
        durationMs: Number(fields.duration_ms || 0),
        byteSize: Number(fields.byte_size || 0),
        errorCode: fields.error_code || null,
        errorReason: fields.error_reason || null,
      }
      await deps.mediaService.applyVideoResult(payload)
    }
    await client.xack(resultsStream, groupName, id)
  }

  const reclaimPending = async () => {
    try {
      const claimed = (await client.call(
        'XAUTOCLAIM',
        resultsStream,
        groupName,
        consumerName,
        String(CLAIM_IDLE_MS),
        '0-0',
        'COUNT',
        '10',
      )) as [string, Array<[string, string[] | null]>] | null
      const entries = claimed?.[1]
      if (!Array.isArray(entries)) return
      for (const item of entries) {
        if (stopped) break
        if (!Array.isArray(item) || typeof item[0] !== 'string') continue
        const [id, flat] = item
        if (!Array.isArray(flat)) {
          await client.xack(resultsStream, groupName, id)
          continue
        }
        await processEntry(id, parseFields(flat))
      }
    } catch {
      // 空流或 NOGROUP 交给主循环重建消费组
    }
  }

  const loop = async () => {
    const ensureGroup = async () => {
      await client.xgroup('CREATE', resultsStream, groupName, '0', 'MKSTREAM').catch((err: unknown) => {
        const msg = err instanceof Error ? err.message : ''
        if (!msg.includes('BUSYGROUP')) throw err
      })
    }
    try {
      await client.connect()
      await ensureGroup()
      await reclaimPending()

      while (!stopped) {
        try {
          const reply = (await client.xreadgroup(
            'GROUP',
            groupName,
            consumerName,
            'COUNT',
            10,
            'BLOCK',
            2000,
            'STREAMS',
            resultsStream,
            '>',
          )) as Array<[string, Array<[string, string[]]>]> | null

          if (!reply) {
            await reclaimPending()
            continue
          }
          for (const [, entries] of reply) {
            for (const [id, flat] of entries) {
              if (stopped) break
              await processEntry(id, parseFields(flat))
            }
          }
        } catch (err) {
          if (stopped) break
          const msg = err instanceof Error ? err.message : 'stream_error'
          if (msg.includes('NOGROUP')) {
            await ensureGroup().catch(() => undefined)
            continue
          }
          deps.logger?.warn({ category: 'redis_stream' }, 'video result consumer error')
          await new Promise((r) => setTimeout(r, 1000))
        }
      }
    } catch {
      if (!stopped) {
        deps.logger?.warn({ category: 'redis_connect' }, 'video result consumer stopped')
      }
    }
  }

  const promise = loop()

  return {
    async stop() {
      stopped = true
      client.disconnect()
      await promise.catch(() => undefined)
    },
  }
}
