/**
 * V1.2-6 真实容器媒体集成测试（C++20 video-worker + Redis Stream + RustFS + Fastify + Postgres）：
 * 1. 视频 presign -> PUT -> confirm -> C++20 Worker 转码去 GPS -> GET /api/videos/:id Range 206 & 未附着 404
 * 2. 聊天图片/视频（purpose='chat'）与贴纸在 DM / MeetRoom 端到端收发、隐私隔离（非成员/拉黑 404、未登录 401）
 * 3. 陌生人 DM 请求态拒绝 image / video / sticker（403）
 * 4. 举报 meet_message 接头消息与幂等
 */
import { execFileSync, spawn, type ChildProcess } from 'node:child_process'
import { createRequire } from 'node:module'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

import { DataError } from '@/data'
import { createApiChatImageUploader, createApiVideoUploader } from '@/data/http/upload'

import { createRegisteredClient, createTestServer, type TestHttpClient, type TestServerContext } from './helpers'

interface SharpPipeline {
  png(): SharpPipeline
  toBuffer(): Promise<Buffer>
}
type SharpFn = (input: {
  create: { width: number; height: number; channels: 3; background: { r: number; g: number; b: number } }
}) => SharpPipeline

const rootRequire = createRequire(import.meta.url)
const serverRequire = createRequire(rootRequire.resolve('../../server/package.json'))
const sharp = serverRequire('sharp') as SharpFn

const COMPOSE_NET = process.env.GS_DOCKER_NETWORK ?? 'gravityslice_default'
const WORKER_IMAGE = process.env.GS_VIDEO_WORKER_IMAGE ?? 'gravityslice-video-worker:latest'

function makeGpsMp4Buffer(): Buffer {
  // 借助 video-worker 镜像内置 ffmpeg 现造一段 2 秒带位置元数据（+31.2304+121.4737/）的 H.264 MP4（命中 C++ 快速重封装通道）
  const tmpName = `/tmp/gs-api-gps-${process.pid}-${Date.now()}.mp4`
  const script =
    `ffmpeg -v error -y -f lavfi -i testsrc=duration=2:size=480x854:rate=15 ` +
    `-f lavfi -i sine=frequency=440:duration=2 -c:v libx264 -pix_fmt yuv420p -c:a aac ` +
    `-metadata location=+31.2304+121.4737/ -metadata com.apple.quicktime.location.ISO6709=+31.2304+121.4737/ ` +
    `-movflags +faststart+use_metadata_tags ${tmpName} && cat ${tmpName} && rm -f ${tmpName}`
  return execFileSync('docker', ['run', '--rm', '--entrypoint', 'sh', WORKER_IMAGE, '-c', script], {
    maxBuffer: 10 * 1024 * 1024,
  })
}

function makeSampleVideoBuffer(ext: string, ffmpegArgs: string): Buffer {
  const tmpName = `/tmp/gs-api-fmt-${process.pid}-${Date.now()}.${ext}`
  const script = `ffmpeg -v error -y ${ffmpegArgs} ${tmpName} && cat ${tmpName} && rm -f ${tmpName}`
  return execFileSync('docker', ['run', '--rm', '--entrypoint', 'sh', WORKER_IMAGE, '-c', script], {
    maxBuffer: 20 * 1024 * 1024,
  })
}

async function catchDataError(p: Promise<unknown>): Promise<DataError> {
  try {
    await p
  } catch (err) {
    expect(err).toBeInstanceOf(DataError)
    return err as DataError
  }
  throw new Error('预期 reject DataError')
}

async function makeFormalUser(env: TestServerContext, name: string, email: string) {
  const { client, api, account } = await createRegisteredClient(env, { email, nickname: name })
  return { client, api, account }
}

function makeChatImgUploader(env: TestServerContext, client: TestHttpClient) {
  return createApiChatImageUploader({
    baseUrl: `${env.baseUrl}/api`,
    fetch: client.fetch,
    getCsrfToken: () => client.getCookie('gs_csrf') ?? null,
  })
}

function makeVideoUploader(env: TestServerContext, client: TestHttpClient) {
  return createApiVideoUploader({
    baseUrl: `${env.baseUrl}/api`,
    fetch: client.fetch,
    getCsrfToken: () => client.getCookie('gs_csrf') ?? null,
  })
}

describe('V1.2-6 C++20 视频 Worker + 聊天富媒体真实容器集成测试', () => {
  let env: TestServerContext
  let workerContainerName = ''
  let workerProc: ChildProcess | null = null
  let gpsMp4: Buffer

  beforeAll(async () => {
    env = await createTestServer({ withOtpObserver: true })
    gpsMp4 = makeGpsMp4Buffer()
    expect(gpsMp4.includes(Buffer.from('31.2304'))).toBe(true)

    workerContainerName = `gs-api-test-vw-${process.pid}`
    // 启动指向测试库 Redis DB 1 与 gs-media-test 的真实 C++20 Worker 容器
    workerProc = spawn(
      'docker',
      [
        'run',
        '--rm',
        '--name',
        workerContainerName,
        '--network',
        COMPOSE_NET,
        '-e',
        'GS_VID_REDIS_URL=redis://redis:6379/1',
        '-e',
        `GS_VID_STREAM_PREFIX=${env.config.vidStreamPrefix}`,
        '-e',
        'GS_VID_GROUP=vid-workers',
        '-e',
        'GS_VID_S3_ENDPOINT=http://rustfs:9000',
        '-e',
        `GS_VID_S3_BUCKET=${env.config.s3Bucket}`,
        '-e',
        `GS_VID_S3_REGION=${env.config.s3Region}`,
        '-e',
        `GS_VID_S3_ACCESS_KEY=${env.config.s3AccessKey}`,
        '-e',
        `GS_VID_S3_SECRET_KEY=${env.config.s3SecretKey}`,
        '-e',
        'GS_VID_FFMPEG_THREADS=2',
        WORKER_IMAGE,
      ],
      { stdio: 'pipe' },
    )
    // 给 Worker 一点时间连上 Redis 并建消费组
    await new Promise((r) => setTimeout(r, 1200))
  }, 60_000)

  afterAll(async () => {
    if (workerContainerName) {
      try {
        execFileSync('docker', ['rm', '-f', workerContainerName], { stdio: 'ignore' })
      } catch {
        // 已退出
      }
    }
    if (workerProc && workerProc.exitCode === null) {
      workerProc.kill('SIGTERM')
    }
    await env.close()
  })

  beforeEach(async () => {
    await env.resetState()
  })

  it('帖子视频经 C++20 Worker 转码剥离 GPS；未附着前 404，附着后支持 Range 206 与封面读取', async () => {
    const { client, api, visitorId } = await createRegisteredClient(env, { nickname: '拍视频' })
    const me = { id: visitorId }
    const uploadVideo = makeVideoUploader(env, client)

    const status = await uploadVideo(me.id, gpsMp4, 'video/mp4', {
      purpose: 'post',
      posterMs: 400,
      focalX: 0.5,
      focalY: 0.3,
    })
    expect(status.status).toBe('ready')
    expect(status.ref).toMatch(/^\/api\/videos\//)
    expect(status.posterRef).toBe(`${status.ref}/poster`)
    expect(status.durationMs).toBeGreaterThanOrEqual(1500)
    expect(status.width).toBeGreaterThan(0)
    expect(status.height).toBeGreaterThan(0)

    // 尚未附着到帖子时直接读取应 404
    const unattachedRes = await env.createClient().raw(status.ref!)
    expect(unattachedRes.status).toBe(404)

    // 附着发帖
    const post = await api.createPost(me.id, {
      title: '测试转码视频',
      text: '路边微风',
      video: {
        ref: status.ref!,
        posterRef: status.posterRef!,
        width: status.width,
        height: status.height,
        durationMs: status.durationMs,
        focalX: 0.5,
        focalY: 0.3,
      },
      aspect: '3:4',
      slice: 'coffee',
    })
    expect(post.video?.ref).toBe(status.ref)

    // HTTP Range 206
    const rangeRes = await env.createClient().raw(status.ref!, {
      headers: { range: 'bytes=0-63' },
    })
    expect(rangeRes.status).toBe(206)
    expect(rangeRes.headers.get('accept-ranges')).toBe('bytes')
    expect(rangeRes.headers.get('content-range')).toMatch(/^bytes 0-63\/\d+$/)
    const chunk = Buffer.from(await rangeRes.arrayBuffer())
    expect(chunk.byteLength).toBe(64)

    // 全量视频字节剥离了 GPS 坐标
    const fullRes = await env.createClient().raw(status.ref!)
    expect(fullRes.status).toBe(200)
    const fullBuf = Buffer.from(await fullRes.arrayBuffer())
    expect(fullBuf.includes(Buffer.from('31.2304'))).toBe(false)
    expect(fullBuf.includes(Buffer.from('121.4737'))).toBe(false)

    // 封面图
    const posterRes = await env.createClient().raw(status.posterRef!)
    expect(posterRes.status).toBe(200)
    expect(posterRes.headers.get('content-type')).toMatch(/^image\//)
  }, 60_000)

  it('DM 陌生人请求态拒绝图片/视频/贴纸；互回后可发且 /api/chat-media/* 严格鉴权与拉黑 404', async () => {
    const a = await makeFormalUser(env, '甲甲', 'vw-a@example.com')
    const b = await makeFormalUser(env, '乙乙', 'vw-b@example.com')
    const outsider = await makeFormalUser(env, '丙丙', 'vw-c@example.com')

    const imgBuf = await sharp({ create: { width: 64, height: 48, channels: 3, background: { r: 20, g: 120, b: 80 } } })
      .png()
      .toBuffer()
    const uploadImgA = makeChatImgUploader(env, a.client)
    const imgA = await uploadImgA(a.account.id, imgBuf, 'image/png')
    expect(imgA.ref).toMatch(/^\/api\/chat-media\//)

    const uploadVidA = makeVideoUploader(env, a.client)
    const vidA = await uploadVidA(a.account.id, gpsMp4, 'video/mp4', { purpose: 'chat', posterMs: 200 })
    expect(vidA.ref).toMatch(/^\/api\/chat-media\/video\//)

    // 未建立 normal 会话前（陌生人请求态）：贴纸 / 图片 / 视频一律 forbidden
    const errSticker = await catchDataError(
      a.api.sendDirectMessage(a.account.id, b.account.id, '', { type: 'sticker', stickerId: 'slice-hi' }),
    )
    expect(errSticker.code).toBe('forbidden')

    const errImg = await catchDataError(
      a.api.sendDirectMessage(a.account.id, b.account.id, '', { type: 'image', image: imgA }),
    )
    expect(errImg.code).toBe('forbidden')

    const errVid = await catchDataError(
      a.api.sendDirectMessage(a.account.id, b.account.id, '', {
        type: 'video',
        video: {
          ref: vidA.ref!,
          posterRef: vidA.posterRef!,
          width: vidA.width,
          height: vidA.height,
          durationMs: vidA.durationMs,
        },
      }),
    )
    expect(errVid.code).toBe('forbidden')

    // 先发纯文字请求，对方回复后升为 normal
    await a.api.sendDirectMessage(a.account.id, b.account.id, '周末喝咖啡吗')
    const stickerReply = await b.api.sendDirectMessage(b.account.id, a.account.id, '', {
      type: 'sticker',
      stickerId: 'slice-coffee',
    })
    expect(stickerReply.conversation.status).toBe('normal')
    expect(stickerReply.message.type).toBe('sticker')

    // 甲发送图片与视频消息
    const imgMsg = await a.api.sendDirectMessage(a.account.id, b.account.id, '', { type: 'image', image: imgA })
    expect(imgMsg.message.type).toBe('image')
    const vidMsg = await a.api.sendDirectMessage(a.account.id, b.account.id, '', {
      type: 'video',
      video: {
        ref: vidA.ref!,
        posterRef: vidA.posterRef!,
        width: vidA.width,
        height: vidA.height,
        durationMs: vidA.durationMs,
      },
    })
    expect(vidMsg.message.type).toBe('video')

    // 会话双方读图 & Range 读视频正常且 Cache-Control: private
    const bImgRes = await b.client.fetch(`${imgA.ref}?visitorId=${b.account.id}`)
    expect(bImgRes.status).toBe(200)
    expect(bImgRes.headers.get('cache-control')).toContain('private')

    const bVidRange = await b.client.fetch(`${vidA.ref!}?visitorId=${b.account.id}`, {
      headers: { range: 'bytes=0-31' },
    })
    expect(bVidRange.status).toBe(206)
    expect(bVidRange.headers.get('cache-control')).toContain('private')

    // 未登录 401，非会话方 404
    const anonRes = await env.createClient().raw(imgA.ref)
    expect(anonRes.status).toBe(401)
    const outsiderRes = await outsider.client.fetch(`${imgA.ref}?visitorId=${outsider.account.id}`)
    expect(outsiderRes.status).toBe(404)
    const outsiderVid = await outsider.client.fetch(`${vidA.ref!}?visitorId=${outsider.account.id}`)
    expect(outsiderVid.status).toBe(404)

    // 乙拉黑甲后，甲无法再读取该会话私域媒体（404）
    await b.api.block(b.account.id, a.account.id)
    const blockedImg = await a.client.fetch(`${imgA.ref}?visitorId=${a.account.id}`)
    expect(blockedImg.status).toBe(404)
  }, 60_000)

  it('接头房间聊天图片 / 贴纸、私域媒体隔离与 meet_message 举报', async () => {
    const a = await makeFormalUser(env, '主理', 'vw-meet-a@example.com')
    const b = await makeFormalUser(env, '同伴', 'vw-meet-b@example.com')
    const outsider = await makeFormalUser(env, '路人', 'vw-meet-c@example.com')

    const sig = await a.api.emitSignal(a.account.id, {
      slice: 'coffee',
      lat: 31.2304,
      lng: 121.4737,
      note: '楼下碰头',
      placeLabel: '静安',
      need: 1,
      ttlMinutes: 30,
    })
    const resp = await b.api.respond(b.account.id, sig.id)
    const room = await a.api.accept(a.account.id, resp.id)
    const roomId = room.id

    const imgBuf = await sharp({ create: { width: 48, height: 48, channels: 3, background: { r: 90, g: 50, b: 190 } } })
      .png()
      .toBuffer()
    const uploaded = await makeChatImgUploader(env, b.client)(b.account.id, imgBuf, 'image/png')

    const m1 = await b.api.sendMeetMessage(b.account.id, roomId, '', { type: 'image', image: uploaded })
    const m2 = await a.api.sendMeetMessage(a.account.id, roomId, '', {
      type: 'sticker',
      stickerId: 'slice-onway',
    })
    expect(m1.type).toBe('image')
    expect(m2.type).toBe('sticker')

    const aRead = await a.client.fetch(`${uploaded.ref}?visitorId=${a.account.id}`)
    expect(aRead.status).toBe(200)
    const outsiderRead = await outsider.client.fetch(`${uploaded.ref}?visitorId=${outsider.account.id}`)
    expect(outsiderRead.status).toBe(404)

    // 举报对方接头消息（含重复提交幂等）
    const r1 = await a.api.report(a.account.id, { targetType: 'meet_message', targetId: m1.id, reason: '广告骚扰' })
    const r2 = await a.api.report(a.account.id, { targetType: 'meet_message', targetId: m1.id, reason: '重复原因' })
    expect(r1.targetType).toBe('meet_message')
    expect(r2.id).toBe(r1.id)
  }, 60_000)

  it('互关好友首次建聊直接发送聊天图片无外键冲突；损坏视频由 Worker 隔离为 failed 不阻塞后续任务', async () => {
    const a = await makeFormalUser(env, '互关甲', 'vw-mut-a@example.com')
    const b = await makeFormalUser(env, '互关乙', 'vw-mut-b@example.com')
    await a.api.followUser(a.account.id, b.account.id)
    await b.api.followUser(b.account.id, a.account.id)

    // 1. 先投递一段畸形非视频字节，验证 C++20 Worker 走失败隔离回写 failed，不卡死消费循环
    const uploadVidA = makeVideoUploader(env, a.client)
    const badErr = await catchDataError(
      uploadVidA(a.account.id, Buffer.from('not-a-valid-mp4-stream-at-all'), 'video/mp4', { purpose: 'chat' }),
    )
    expect(badErr.code).toBe('invalid_input')

    // 2. 紧接着互关好友在尚无 direct_conversations 行时首条直接发图片与转码视频，必须 201 normal 成功
    const imgBuf = await sharp({ create: { width: 60, height: 60, channels: 3, background: { r: 200, g: 80, b: 40 } } })
      .png()
      .toBuffer()
    const firstImg = await makeChatImgUploader(env, a.client)(a.account.id, imgBuf, 'image/png')
    const firstDm = await a.api.sendDirectMessage(a.account.id, b.account.id, '', {
      type: 'image',
      image: firstImg,
    })
    expect(firstDm.conversation.status).toBe('normal')
    expect(firstDm.message.type).toBe('image')

    const nextVid = await uploadVidA(a.account.id, gpsMp4, 'video/mp4', { purpose: 'chat', posterMs: 100 })
    const secondDm = await a.api.sendDirectMessage(a.account.id, b.account.id, '', {
      type: 'video',
      video: {
        ref: nextVid.ref!,
        posterRef: nextVid.posterRef!,
        width: nextVid.width,
        height: nextVid.height,
        durationMs: nextVid.durationMs,
      },
    })
    expect(secondDm.message.type).toBe('video')
  }, 60_000)

  it('全平台多格式（Windows AVI/MKV HEVC、Apple MOV HEVC、Android 3GP）与超 60 秒长视频（75 秒）均能转码剥离 GPS', async () => {
    const { client, api, visitorId } = await createRegisteredClient(env, { nickname: '全格式达人' })
    const uploadVideo = makeVideoUploader(env, client)

    const samples: Array<{ label: string; mime: Parameters<typeof uploadVideo>[2]; buf: Buffer; minMs: number }> = [
      {
        label: 'Windows AVI (mpeg4+mp3)',
        mime: 'video/x-msvideo',
        buf: makeSampleVideoBuffer(
          'avi',
          '-f lavfi -i testsrc=duration=2:size=320x240:rate=15 -f lavfi -i sine=frequency=440:duration=2 -c:v mpeg4 -c:a libmp3lame',
        ),
        minMs: 1500,
      },
      {
        label: 'Windows/Android MKV (HEVC+Opus+GPS)',
        mime: 'video/x-matroska',
        buf: makeSampleVideoBuffer(
          'mkv',
          '-f lavfi -i testsrc=duration=2:size=320x240:rate=15 -f lavfi -i sine=frequency=520:duration=2 -c:v libx265 -x265-params log-level=none -pix_fmt yuv420p -c:a libopus -metadata location=+31.2304+121.4737/',
        ),
        minMs: 1500,
      },
      {
        label: 'iOS/macOS MOV (HEVC+AAC+ISO6709)',
        mime: 'video/quicktime',
        buf: makeSampleVideoBuffer(
          'mov',
          '-f lavfi -i testsrc=duration=2:size=320x240:rate=15 -f lavfi -i sine=frequency=600:duration=2 -c:v libx265 -x265-params log-level=none -pix_fmt yuv420p -c:a aac -metadata com.apple.quicktime.location.ISO6709=+31.2304+121.4737/',
        ),
        minMs: 1500,
      },
      {
        label: 'Android 3GP (mpeg4+aac)',
        mime: 'video/3gpp',
        buf: makeSampleVideoBuffer(
          '3gp',
          '-f lavfi -i testsrc=duration=2:size=352x288:rate=15 -f lavfi -i sine=frequency=440:duration=2 -c:v mpeg4 -c:a aac -ar 44100',
        ),
        minMs: 1500,
      },
      {
        label: '75 秒长视频（突破原 60 秒上限，走 H.264 快速重封装毫秒级完成）',
        mime: 'video/mp4',
        buf: makeSampleVideoBuffer(
          'mp4',
          '-f lavfi -i color=c=blue:s=160x90:r=5:d=75 -c:v libx264 -preset ultrafast -pix_fmt yuv420p -movflags +faststart',
        ),
        minMs: 70_000,
      },
    ]

    for (const s of samples) {
      const status = await uploadVideo(visitorId, s.buf, s.mime, { purpose: 'post', posterMs: 300 })
      expect(status.status, s.label).toBe('ready')
      expect(status.ref, s.label).toMatch(/^\/api\/videos\//)
      expect(status.durationMs, s.label).toBeGreaterThanOrEqual(s.minMs)
      expect(status.width, s.label).toBeGreaterThan(0)
      expect(status.height, s.label).toBeGreaterThan(0)

      const post = await api.createPost(visitorId, {
        text: `格式验证 ${s.label}`,
        video: {
          ref: status.ref!,
          posterRef: status.posterRef!,
          width: status.width,
          height: status.height,
          durationMs: status.durationMs,
          focalX: 0.5,
          focalY: 0.5,
        },
        slice: 'coffee',
      })
      const fullRes = await env.createClient().raw(post.video!.ref)
      expect(fullRes.status, s.label).toBe(200)
      const fullBuf = Buffer.from(await fullRes.arrayBuffer())
      expect(fullBuf.includes(Buffer.from('31.2304')), `${s.label} 不含 GPS`).toBe(false)
      expect(fullBuf.includes(Buffer.from('121.4737')), `${s.label} 不含 GPS`).toBe(false)
    }
  }, 120_000)
})
