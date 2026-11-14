/* global process, URL, Buffer, Request, Response, console, setTimeout */
// 本地假后端（DATA §13.5，仅测试）：Node HTTP 服务，只监听 127.0.0.1，
// 把请求转给 sites/functions/routes.mjs 的 application（假数据库 + 真实时钟），与 createSiteHarness 同一套装配。
// 启动：node tests/support/fake-site-server.mjs [端口，缺省 5197]
// 仅测试用的入口：POST /__test/reset 清空假数据库。不触达任何外部网络。
import http from 'node:http'
import { fileURLToPath } from 'node:url'
import { createServer as createViteServer } from 'vite'

const PORT = Number(process.argv[2] ?? process.env.GS_FAKE_SITE_PORT ?? 5197)
const HOST = '127.0.0.1'

// 经 vite 的 ssr 加载器读 TS（假数据库与 BackendError 替身），沿用项目的 @ 别名
const vite = await createViteServer({
  configFile: false,
  root: fileURLToPath(new URL('../..', import.meta.url)),
  resolve: { alias: { '@': fileURLToPath(new URL('../../src', import.meta.url)) } },
  server: { middlewareMode: true, hmr: false, watch: null },
  appType: 'custom',
  logLevel: 'error',
})
const { createFakeSiteDb, TestBackendError } = await vite.ssrLoadModule('/tests/support/fake-site-db.ts')
const { application } = await import('../../sites/functions/routes.mjs')

let fake = createFakeSiteDb()
let handler

// 假高德（M3-6 E2E）：只在本进程内回答，绝不联网。按搜索词分流：
//   含「故障」→ status 0（站点应回 503）；含「无此地」→ 空结果；以「慢」开头 → 1.5 秒后返回「慢结果」；
//   其余 → 一个以搜索词命名的北京地点（与默认的上海原点不同城，便于看出原点切换）。
// 每次请求记入 amapCalls，GET /__test/amap-calls 读取、POST /__test/amap-calls/reset 清空。
const FAKE_AMAP_KEY = 'e2e-fake-amap-key-0000'
let amapCalls = []
const fakeAmapFetch = async (input) => {
  const url = new URL(String(input))
  amapCalls.push({ path: url.pathname, keywords: url.searchParams.get('keywords'), address: url.searchParams.get('address') })
  const ok = (extra) => new Response(JSON.stringify({ status: '1', info: 'OK', infocode: '10000', ...extra }), { status: 200 })
  if (url.pathname === '/v3/ip') return new Response('{}', { status: 200 })
  if (url.pathname === '/v3/geocode/geo') {
    // 真实高德对乱码词会在地理编码一步回 status 0 + infocode 30001（平台验证 2026-11-14）；站点应当当作没结果
    if ((url.searchParams.get('address') ?? '') === 'zxqvjk') {
      return new Response(JSON.stringify({ status: '0', info: 'ENGINE_RESPONSE_DATA_ERROR', infocode: '30001' }), { status: 200 })
    }
    return ok({ count: '0', geocodes: [] })
  }
  const kw = url.searchParams.get('keywords') ?? ''
  if (kw.includes('故障')) return new Response(JSON.stringify({ status: '0', info: 'INVALID_USER_KEY', infocode: '10001' }), { status: 200 })
  if (kw.includes('无此地') || kw === 'zxqvjk') return ok({ count: '0', pois: [] })
  if (kw.startsWith('慢')) {
    await new Promise((r) => setTimeout(r, 1500))
    return ok({ count: '1', pois: [{ id: 'S1', name: '慢结果', address: '慢路1号', pname: '北京市', cityname: '北京市', adname: '朝阳区', location: '116.482086,39.990496' }] })
  }
  const pois = Array.from({ length: kw === '多' ? 12 : 2 }, (_, i) => ({
    id: `B${i}`, name: `${kw}${i === 0 ? '' : i + 1}`, address: '测试路1号', pname: '北京市', cityname: '北京市', adname: '朝阳区',
    location: `${(116.482086 + i * 0.02).toFixed(6)},${(39.990496 + i * 0.02).toFixed(6)}`,
  }))
  return ok({ count: String(pois.length), pois })
}

function build() {
  return application({ db: fake.client, BackendError: TestBackendError, now: () => Date.now(), dev: false, fetch: fakeAmapFetch, amapKey: FAKE_AMAP_KEY })
}
handler = build()

async function readBody(req) {
  const chunks = []
  for await (const chunk of req) chunks.push(chunk)
  return Buffer.concat(chunks)
}

const server = http.createServer(async (req, res) => {
  try {
    if (req.method === 'POST' && req.url === '/__test/reset') {
      fake = createFakeSiteDb()
      handler = build()
      res.writeHead(204).end()
      return
    }
    if (req.method === 'GET' && req.url === '/__test/amap-calls') {
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(amapCalls))
      return
    }
    if (req.method === 'POST' && req.url === '/__test/amap-calls/reset') {
      amapCalls = []
      res.writeHead(204).end()
      return
    }
    const hasBody = req.method !== 'GET' && req.method !== 'HEAD'
    const request = new Request(`http://${req.headers.host ?? `${HOST}:${PORT}`}${req.url}`, {
      method: req.method,
      headers: req.headers,
      body: hasBody ? await readBody(req) : undefined,
    })
    const response = await handler({ request })
    const headers = {}
    response.headers.forEach((value, key) => {
      headers[key] = value
    })
    res.writeHead(response.status, headers)
    res.end(Buffer.from(await response.arrayBuffer()))
  } catch (error) {
    res.writeHead(500, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ error: { code: 'internal', reason: `假后端异常：${String(error)}` } }))
  }
})

server.listen(PORT, HOST, () => console.log(`fake site backend on http://${HOST}:${PORT}`))
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    server.close()
    void vite.close().finally(() => process.exit(0))
  })
}
