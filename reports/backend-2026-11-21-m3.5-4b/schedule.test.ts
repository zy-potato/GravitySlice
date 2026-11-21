/**
 * M3.5-4b 无事务计数的随机调度检查（backend 交付附件）。
 * 方法同 M3-5：每次数据库调用的结果交付前随机让出 0–3 个宏任务、0–20 个微任务，多个请求并发交错。
 * GS_ROUTES=<路径> 时改用变异过的 routes.mjs（见 mutate.sh），用来确认这些不变量真能抓到错误。
 * 不变量：
 *  A 同感计数：所有请求结束后 posts.like_count == post_marks 里 liked 的行数（无读时纠正，只看写路径自己收敛）
 *  B 全站图片上限：放行后的总字节 < 上限 + 一张图（「最多超一次上传」）
 *  C 每日发帖：同一访客并发发帖，当天成功 ≤ 5
 *  D 图片认领：两个并发发帖用同一张图，最多一个成功，图片挂在成功那篇上
 */
import { describe, expect, it } from 'vitest'
import { T0, harness, jpeg } from './fixtures'

const ROUTES = process.env.GS_ROUTES ?? '/Users/zy/Personal/引力切片GravitySlice/sites/functions/routes.mjs'
const SEEDS = Number(process.env.GS_SEEDS ?? 300)

function rng(seed: number) {
  let x = seed * 2654435761 >>> 0 || 1
  return () => {
    x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0
    return x / 4294967296
  }
}

async function jitter(r: () => number) {
  const macro = Math.floor(r() * 4)
  for (let i = 0; i < macro; i++) await new Promise((res) => setTimeout(res, 0))
  const micro = Math.floor(r() * 21)
  for (let i = 0; i < micro; i++) await Promise.resolve()
}

/** 包一层假库客户端：每次查询 then 之前随机让出 */
function jitterDb(client: { from: (t: string) => unknown }, r: () => number) {
  const wrap = (q: unknown): unknown =>
    new Proxy(q as object, {
      get(target, prop) {
        if (prop === 'then') {
          return (ok: (v: unknown) => unknown, bad: (e: unknown) => unknown) =>
            jitter(r).then(() => (target as PromiseLike<unknown>).then(ok, bad))
        }
        const v = (target as Record<string | symbol, unknown>)[prop]
        return typeof v === 'function' ? (...args: unknown[]) => wrap((v as (...a: unknown[]) => unknown).apply(target, args)) : v
      },
    })
  return { from: (t: string) => wrap(client.from(t)) }
}

async function setupFor(seed: number, opts: { imageTotalLimit?: number } = {}) {
  const { application } = await import(/* @vite-ignore */ ROUTES)
  const r = rng(seed)
  let jitterOn = false
  const h = harness({
    app: application,
    imageTotalLimit: opts.imageTotalLimit,
    db: (fake) => {
      const j = jitterDb(fake.client as never, r)
      return { from: (t: string) => (jitterOn ? j.from(t) : (fake.client as { from: (t: string) => unknown }).from(t)) }
    },
  })
  return { h, r, on: () => { jitterOn = true }, off: () => { jitterOn = false } }
}

describe(`随机调度（${SEEDS} 个种子，routes=${ROUTES.split('/').slice(-2).join('/')}）`, () => {
  it('A 同感计数收敛到真实行数', async () => {
    const failures: number[] = []
    for (let seed = 1; seed <= SEEDS; seed++) {
      const { h, r, on, off } = await setupFor(seed)
      const people = []
      for (let i = 0; i < 6; i++) people.push((await h.newVisitor()).identity)
      const post = await (await h.raw('POST', '/api/posts', { identity: people[0]!, body: { text: 'x' } })).json()
      on()
      await Promise.all(people.map(async (who) => {
        for (let k = 0; k < 3; k++) {
          await h.raw('POST', `/api/posts/${post.id}/like`, { identity: who, body: { on: r() < 0.6 } })
        }
      }))
      off()
      const likes = h.fake.dump('post_marks').filter((m) => m.post_id === post.id && m.kind === 'liked').length
      const cache = h.fake.dump('posts').find((p) => p.id === post.id)?.like_count
      if (cache !== likes) failures.push(seed)
    }
    expect(failures).toEqual([])
  })

  it('B 全站图片上限最多超出一张', async () => {
    const failures: number[] = []
    const size = 3000
    const limit = 3 * size + 500
    let accepted = 0
    for (let seed = 1; seed <= SEEDS; seed++) {
      const { h, on, off } = await setupFor(seed, { imageTotalLimit: limit })
      const people = []
      for (let i = 0; i < 6; i++) people.push((await h.newVisitor()).identity)
      await h.raw('POST', '/api/post-images', { identity: people[0]!, rawBody: jpeg(10, 10, { size }), contentType: 'image/jpeg' })
      on()
      const results = await Promise.all(people.map((who) =>
        h.raw('POST', '/api/post-images', { identity: who, rawBody: jpeg(10, 10, { size }), contentType: 'image/jpeg' }).then((res) => res.status)))
      off()
      accepted += results.filter((s) => s === 201).length
      const total = h.fake.dump('post_images').filter((row) => row.status === 'ready').reduce((sum, row) => sum + Number(row.bytes), 0)
      if (total >= limit + size || results.some((s) => s !== 201 && s !== 503)) failures.push(seed)
    }
    expect(failures).toEqual([])
    expect(accepted).toBeGreaterThan(0)
  })

  it('C 每日发帖并发不超过 5', async () => {
    const failures: number[] = []
    for (let seed = 1; seed <= SEEDS; seed++) {
      const { h, on, off } = await setupFor(seed)
      const me = (await h.newVisitor()).identity
      on()
      const results = await Promise.all(Array.from({ length: 8 }, (_, i) =>
        h.raw('POST', '/api/posts', { identity: me, body: { text: `p${i}` } }).then((res) => res.status)))
      off()
      const ok = results.filter((s) => s === 201).length
      if (process.env.GS_DEBUG === String(seed)) console.log(seed, results)
      // 只查安全性；全部 429 是既有 claim 写后复核的「并发时偏严」（DATA §12，limits.mjs 注释），不算错
      if (ok > 5 || h.fake.dump('posts').length !== ok || results.some((s) => s !== 201 && s !== 429)) failures.push(seed)
    }
    expect(failures).toEqual([])
  })

  it('D 同一张图并发认领只成功一次', async () => {
    const failures: number[] = []
    for (let seed = 1; seed <= SEEDS; seed++) {
      const { h, on, off } = await setupFor(seed)
      const me = (await h.newVisitor()).identity
      const up = await (await h.raw('POST', '/api/post-images', { identity: me, rawBody: jpeg(10, 10), contentType: 'image/jpeg' })).json()
      on()
      const results = await Promise.all([0, 1, 2].map((i) =>
        h.raw('POST', '/api/posts', { identity: me, body: { text: `p${i}`, images: [{ ref: up.ref, width: 10, height: 10 }] } })
          .then(async (res) => ({ status: res.status, body: await res.json() }))))
      off()
      const ok = results.filter((x) => x.status === 201)
      const image = h.fake.dump('post_images')[0]
      if (ok.length !== 1 || image?.post_id !== ok[0]?.body.id || image?.status !== 'attached' || h.fake.dump('posts').length !== 1) failures.push(seed)
    }
    expect(failures).toEqual([])
  })
})
void T0
