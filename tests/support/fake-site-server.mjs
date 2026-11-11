/* global process, URL, Buffer, Request, console */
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
let handler = build()

function build() {
  return application({ db: fake.client, BackendError: TestBackendError, now: () => Date.now(), dev: false })
}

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
