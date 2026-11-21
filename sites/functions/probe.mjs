/* global Response, Headers, URL, crypto, fetch, Deno, setTimeout, clearTimeout, TextDecoder */
// 站点存储探针（DATA.md §28.1）：只在 application({ dev: true }) 时由 routes.mjs 分派到这里；dev=false 时这些路由与未知路由同响应。
// 只碰存储桶 gs-probe 里 probe/ 前缀的对象；环境变量只列名字；错误信息去掉查询串、截到 300 字；不记日志。
// 数据库只碰 ⑧（DATA §29.4）写的行：post_images 里 status 'probe'、uploader_id 以 'probe-' 开头的行及其分块，
// 以及页面在 ⑧ 里自己上传、还没挂到帖子上的那一张图（清理时按 id 删）。
// 平台模块（index.ts 的 `import * as qoder`）经参数 platform 传入；本地 harness 不传时如实报告「无平台模块」。
import { base64ToBytes, bytesToBase64 } from './images.mjs'
import { VideoMetaError, scanVideoMetadata, stripVideoLocation } from './media.mjs'
import { isUuid, newUuid } from './text.mjs'

const BUCKET = 'gs-probe'
const PREFIX = 'probe'
const PROBE_PATH = /^probe\/[A-Za-z0-9_-]{16}\.(jpg|webp|mp4|mov|webm|bin)$/
const PROBE_NAME = /^[A-Za-z0-9_-]{16}\.(jpg|webp|mp4|mov|webm|bin)$/
const BODY_LIMIT = 64 * 1024 * 1024
const ERROR_TEXT_MAX = 300
const ENV_NAME = /STORAGE|BUCKET|S3|OSS|COS|BLOB|FILE|CDN/i
const STORAGE_NAME = /storage|bucket|file|blob|upload|object/i
/** 平台导出只对像工厂的名字做无参调用；名字带副作用动词的一律不调、只列名字（code B-1） */
const FACTORY_NAME = /^(?:(?:create|get|use|new|make)\w*(?:storage|bucket|client)|storage)$/i
const SIDE_EFFECT_NAME =
  /delete|remove|empty|clear|upload|put|write|drop|destroy|purge|move|copy|update|set|reset|wipe|erase|flush|truncate|dispose|close|revoke|rotate|evict|prune|sync|migrate|restore|format|init/i
/** probe/ 下最多留这么多对象，满了先做 ⑦ 清理（code B-5） */
const PROBE_OBJECT_MAX = 20
const CALL_TIMEOUT_MS = 5000
const SIGNED_URL_SECONDS = 600
const NAME_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-'

// ---------------------------------------------------------------- 小工具

function json(body, status = 200) {
  return Response.json(body, { status, headers: { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' } })
}

const callableExport = (name) => FACTORY_NAME.test(name) && !SIDE_EFFECT_NAME.test(name)

const toHex = (buffer) => [...new Uint8Array(buffer)].map((b) => b.toString(16).padStart(2, '0')).join('')

/**
 * 依次替换成「…」的密钥形态（code B-2、B-2a）：任何协议地址里的账号密码（含 postgres:// 等连接串）、查询串、
 * Bearer 与 Basic 认证、JWT、Supabase 新密钥、AWS 访问键、cookie 整行、密钥字段的值、32 位以上的连续串
 */
const SECRET_PATTERNS = [
  // 贪婪匹配到最后一个 @：账号密码里没编码的 / 与多个 @ 也换掉（code B-2b），多换掉一点主机也没关系
  [/\b([a-z][a-z0-9+.-]*:\/\/)\S+@/gi, '$1…@'],
  [/\?[^\s"'<>]*/g, '?…'],
  [/Bearer\s+[^\s"']+/gi, 'Bearer …'],
  [/\bBasic\s+[A-Za-z0-9+/=]+/gi, 'Basic …'],
  [/eyJ[\w-]+\.[\w-]+\.[\w-]*/g, '…'],
  [/sb_(?:secret|publishable)_[\w-]+/g, '…'],
  [/A(?:KIA|SIA)[0-9A-Z]{16}/g, '…'],
  [/(\b(?:set-)?cookie["']?\s*[:=]\s*)[^\r\n]*/gi, '$1…'],
  [
    /(["']?(?:api[-_]?key|authorization|secret|token|signature|password|passwd|pwd|access[-_]?key|private[-_]?key|credential|session|cookie)["']?\s*[:=]\s*)("[^"]*"|'[^']*'|[^\s,;&}]+)/gi,
    '$1…',
  ],
  [/[A-Za-z0-9+/=_-]{32,}/g, '…'],
]

/** 错误信息脱敏后截到 300 字；先截到 4000 字再替换，超长输入也是线性耗时 */
function cleanText(text) {
  let out = String(text).slice(0, 4000)
  for (const [pattern, replacement] of SECRET_PATTERNS) out = out.replace(pattern, replacement)
  return out.slice(0, ERROR_TEXT_MAX)
}

/** 只取错误对象的字符串字段，绝不整体序列化（对象里可能带请求头、配置与密钥） */
function errorInfo(error) {
  if (typeof error === 'string' || typeof error === 'number') return { name: typeof error, message: cleanText(error) }
  const field = (key) => {
    try {
      const value = error?.[key]
      return typeof value === 'string' || typeof value === 'number' ? String(value) : null
    } catch {
      return null
    }
  }
  const message = ['message', 'error', 'error_description', 'msg'].map(field).find((v) => v !== null) ?? ''
  const info = { name: cleanText(field('name') ?? typeof error).slice(0, 60), message: cleanText(message) }
  const code = field('code')
  if (code !== null) info.code = cleanText(code).slice(0, 40)
  const status = field('statusCode') ?? field('status')
  if (status !== null) info.status = cleanText(status).slice(0, 10)
  return info
}

/** 对象自身与原型链（到 Object.prototype 为止，最多 3 层）上的键名；只取名字，不读值 */
function keysOf(value) {
  if (value === null || (typeof value !== 'object' && typeof value !== 'function')) return null
  const proto = new Set()
  let p = Object.getPrototypeOf(value)
  for (let depth = 0; p && p !== Object.prototype && p !== Function.prototype && depth < 3; depth += 1) {
    for (const key of Object.getOwnPropertyNames(p)) if (key !== 'constructor') proto.add(key)
    p = Object.getPrototypeOf(p)
  }
  return { own: Object.getOwnPropertyNames(value).sort(), proto: [...proto].sort() }
}

/** 调用一次并限时；同步抛错与异步拒绝都收成 { ok: false, error } */
async function settle(fn) {
  let timer
  try {
    const value = await Promise.race([
      Promise.resolve().then(fn),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('timeout')), CALL_TIMEOUT_MS)
      }),
    ])
    return { ok: true, value }
  } catch (error) {
    return { ok: false, error: errorInfo(error) }
  } finally {
    clearTimeout(timer)
  }
}

/** supabase 风格的 { data, error } 结果：error 非空即失败 */
function resultError(value) {
  return value && typeof value === 'object' && value.error ? errorInfo(value.error) : null
}

/** 流式读请求体，超过 limit 即停读；按 content-length 预分配，避免大文件时内存翻倍 */
async function readBody(request, limit) {
  const declared = Number(request.headers.get('content-length'))
  let buffer = Number.isSafeInteger(declared) && declared > 0 && declared <= limit ? new Uint8Array(declared) : null
  const chunks = []
  let size = 0
  let truncated = false
  const append = (chunk) => {
    if (buffer && size + chunk.length <= buffer.length) {
      buffer.set(chunk, size)
    } else {
      if (buffer) chunks.push(buffer.subarray(0, size))
      buffer = null
      chunks.push(chunk)
    }
    size += chunk.length
  }
  const reader = request.body?.getReader()
  if (reader) {
    try {
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        if (size + value.length > limit) {
          append(value.subarray(0, limit - size))
          truncated = true
          await reader.cancel()
          break
        }
        append(value)
      }
    } finally {
      reader.releaseLock()
    }
  }
  if (buffer) return { bytes: buffer.subarray(0, size), truncated }
  const bytes = new Uint8Array(size)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.length
  }
  return { bytes, truncated }
}

const ascii = (bytes, from, to) => String.fromCharCode(...bytes.subarray(from, to))

/** 按内容定扩展名与类型（不信请求头） */
function sniff(bytes, kind) {
  if (kind === 'image') {
    if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return { ext: 'jpg', type: 'image/jpeg' }
    if (ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 12) === 'WEBP') return { ext: 'webp', type: 'image/webp' }
    return { ext: 'bin', type: 'application/octet-stream' }
  }
  if (bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) return { ext: 'webm', type: 'video/webm' }
  if (ascii(bytes, 4, 8) === 'ftyp') {
    return ascii(bytes, 8, 12) === 'qt  ' ? { ext: 'mov', type: 'video/quicktime' } : { ext: 'mp4', type: 'video/mp4' }
  }
  return { ext: 'mov', type: 'video/quicktime' }
}

const TYPE_BY_EXT = {
  jpg: 'image/jpeg', webp: 'image/webp', mp4: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm', bin: 'application/octet-stream',
}

/**
 * 经函数读回的响应头（code B-7）：内容类型只按服务端生成的扩展名定，不信存储记录的类型
 * （直传时那是上传者自己填的，可能是 text/html）；再加 nosniff 与沙箱 CSP，bin 一律当附件下载
 */
function readBackHeaders(ext, extra) {
  const headers = {
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    'content-security-policy': "default-src 'none'; sandbox",
    'content-type': TYPE_BY_EXT[ext] ?? TYPE_BY_EXT.bin,
    ...extra,
  }
  if (ext === 'bin' || !TYPE_BY_EXT[ext]) headers['content-disposition'] = 'attachment'
  return headers
}

/** 图片带 EXIF（JPEG 的 APP1 Exif、WebP 的 EXIF 块）就不收：探针也不让位置进存储 */
function hasImageExif(bytes) {
  const head = bytes.subarray(0, 256 * 1024)
  for (let i = 0; i + 6 <= head.length; i += 1) {
    if (head[i] === 0x45 && ascii(head, i, i + 4) === 'Exif' && head[i + 4] === 0 && head[i + 5] === 0) return true
    if (head[i] === 0x45 && ascii(head, i, i + 4) === 'EXIF' && ascii(bytes, 8, 12) === 'WEBP') return true
  }
  return false
}

function scanSummary(bytes) {
  try {
    const { container, findings } = scanVideoMetadata(bytes)
    return { ok: true, container, findings }
  } catch (error) {
    return { ok: false, error: error instanceof VideoMetaError ? error.code : 'internal' }
  }
}

// ---------------------------------------------------------------- 探针

export function createProbe({
  db, platform, randomBytes, now = () => Date.now(), fetch: fetchImpl = (input, init) => fetch(input, init), images = null,
}) {
  const hasPlatform = platform !== null && typeof platform === 'object'

  function newPath(ext) {
    const name = [...randomBytes(16)].map((b) => NAME_ALPHABET[b & 63]).join('')
    return `${PREFIX}/${name}.${ext}`
  }

  /** 可能的存储客户端：db.storage，以及平台导出里名字像存储的（函数类只调像工厂的名字，无参调用一次） */
  async function storageClients() {
    const clients = []
    const notes = []
    const add = (name, value) => {
      if (value === null || typeof value !== 'object') return
      clients.push({ name, client: value })
      let nested
      try {
        nested = value.storage
      } catch {
        nested = undefined
      }
      if (nested && typeof nested === 'object') clients.push({ name: `${name}.storage`, client: nested })
    }
    try {
      const storage = db?.storage
      if (storage && typeof storage === 'object') add('db.storage', storage)
      else notes.push({ name: 'db.storage', note: '不存在' })
    } catch (error) {
      notes.push({ name: 'db.storage', error: errorInfo(error) })
    }
    if (!hasPlatform) {
      notes.push({ name: 'platform', note: '无平台模块' })
      return { clients, notes }
    }
    for (const name of Object.keys(platform).filter((n) => STORAGE_NAME.test(n)).sort()) {
      const value = platform[name]
      if (typeof value === 'function') {
        if (!callableExport(name)) continue
        const called = await settle(() => value())
        if (called.ok) add(`${name}()`, called.value)
        else notes.push({ name: `${name}()`, error: called.error })
      } else {
        add(name, value)
      }
    }
    return { clients, notes }
  }

  /** supabase 风格的桶接口 client.from(bucket)，没有就是 null */
  function bucketOf(client) {
    try {
      return typeof client.from === 'function' ? client.from(BUCKET) : null
    } catch {
      return null
    }
  }

  async function bucketApis() {
    const { clients, notes } = await storageClients()
    const apis = []
    for (const { name, client } of clients) {
      const api = bucketOf(client)
      if (api && typeof api === 'object') apis.push({ name: `${name}.from('${BUCKET}')`, api, client })
    }
    return { apis, notes }
  }

  // ---- GET /_probe/platform

  async function platformInfo() {
    const body = { exports: null, db: null, storageCandidates: [], env: null, deno: null }
    if (hasPlatform) {
      body.exports = Object.keys(platform).sort().map((name) => ({ name, type: typeof platform[name] }))
    } else {
      body.note = '无平台模块'
    }
    const dbInfo = { type: typeof db, keys: keysOf(db), hasStorage: false, storage: null }
    try {
      const storage = db?.storage
      dbInfo.hasStorage = storage !== undefined && storage !== null
      if (dbInfo.hasStorage) dbInfo.storage = { type: typeof storage, keys: keysOf(storage) }
    } catch (error) {
      dbInfo.storageError = errorInfo(error)
    }
    body.db = dbInfo
    if (hasPlatform) {
      for (const name of Object.keys(platform).filter((n) => STORAGE_NAME.test(n)).sort()) {
        const value = platform[name]
        const item = { name, type: typeof value }
        if (typeof value === 'function' && !callableExport(name)) {
          item.called = false
          item.skipped = '名字不像工厂或带副作用，不调用'
        } else if (typeof value === 'function') {
          const called = await settle(() => value())
          item.called = true
          if (called.ok) {
            item.ok = true
            item.returnType = called.value === null ? 'null' : typeof called.value
            item.keys = keysOf(called.value)
          } else {
            item.ok = false
            item.error = called.error
          }
        } else {
          item.keys = keysOf(value)
        }
        body.storageCandidates.push(item)
      }
    }
    body.env = envNames()
    body.deno = typeof Deno !== 'undefined' && Deno?.version ? { ...Deno.version } : null
    return json(body)
  }

  /**
   * 环境变量只列名字。Deno 没有「只列名字」的接口，只能 toObject 后立刻取键名：
   * 值不赋给任何变量、不比较、不输出，整个对象随即丢弃。
   * 后续任何人都不得在这里加日志、调试输出或读取值（code B-3）。
   */
  function envNames() {
    if (typeof Deno === 'undefined' || !Deno?.env) return { available: false, names: [] }
    try {
      const names = Object.keys(Deno.env.toObject()).filter((n) => ENV_NAME.test(n)).sort()
      return { available: true, names }
    } catch (error) {
      return { available: false, error: errorInfo(error) }
    }
  }

  // ---- POST /_probe/echo

  async function echo(request) {
    const started = now()
    const { bytes, truncated } = await readBody(request, BODY_LIMIT)
    const digest = toHex(await crypto.subtle.digest('SHA-256', bytes)).slice(0, 16)
    return json({ ok: true, bytes: bytes.length, truncated, sha256: digest, ms: Math.max(0, now() - started), limit: BODY_LIMIT })
  }

  // ---- 存储

  async function readUpload(request) {
    const { bytes, truncated } = await readBody(request, BODY_LIMIT)
    if (truncated) return { failure: json({ ok: false, error: { code: 'too_large', limit: BODY_LIMIT } }, 413) }
    if (bytes.length === 0) return { failure: json({ ok: false, error: { code: 'empty' } }, 400) }
    return { bytes }
  }

  /** 拿公开地址与签名地址，各自 try/catch；拿不到就是 null 加错误 */
  async function urlsFor(api, path) {
    const out = { publicUrl: null, signedUrl: null }
    if (typeof api.getPublicUrl === 'function') {
      const got = await settle(() => api.getPublicUrl(path))
      const value = got.ok ? got.value : null
      out.publicUrl = value?.data?.publicUrl ?? value?.publicUrl ?? (typeof value === 'string' ? value : null)
      if (!got.ok) out.publicUrlError = got.error
      else if (resultError(value)) out.publicUrlError = resultError(value)
    } else {
      out.publicUrlError = { name: 'missing', message: '无 getPublicUrl' }
    }
    if (typeof api.createSignedUrl === 'function') {
      const got = await settle(() => api.createSignedUrl(path, SIGNED_URL_SECONDS))
      const value = got.ok ? got.value : null
      out.signedUrl = value?.data?.signedUrl ?? value?.data?.signedURL ?? value?.signedUrl ?? (typeof value === 'string' ? value : null)
      if (!got.ok) out.signedUrlError = got.error
      else if (resultError(value)) out.signedUrlError = resultError(value)
    } else {
      out.signedUrlError = { name: 'missing', message: '无 createSignedUrl' }
    }
    return out
  }

  async function put(request, url) {
    const kind = url.searchParams.get('kind')
    if (kind !== 'image' && kind !== 'video') return json({ ok: false, error: { code: 'invalid_kind' } }, 400)
    const read = await readUpload(request)
    if (read.failure) return read.failure
    let bytes = read.bytes
    const extra = {}
    if (kind === 'video') {
      // 探针也不让位置进存储：先去位置，去不了就不写
      try {
        const stripped = stripVideoLocation(bytes)
        bytes = stripped.bytes
        extra.stripped = { removed: stripped.removed }
      } catch (error) {
        if (!(error instanceof VideoMetaError)) throw error
        return json({ ok: false, error: { code: error.code, reason: error.message } }, 400)
      }
    } else if (hasImageExif(bytes)) {
      return json({ ok: false, error: { code: 'exif', reason: '图片带 EXIF，探针不收' } }, 400)
    }
    if (await probeFull()) return tooMany()
    const { ext, type } = sniff(bytes, kind)
    const path = newPath(ext)
    const { clients, notes } = await storageClients()
    const attempts = []
    let bucketCreate = null

    const tryShape = async (shape, call) => {
      const started = now()
      const got = await settle(call)
      const failure = got.ok ? resultError(got.value) : got.error
      attempts.push({ shape, ok: !failure, ms: Math.max(0, now() - started), ...(failure ? { error: failure } : {}) })
      return !failure
    }

    for (const { name, client } of clients) {
      const api = bucketOf(client)
      if (api && typeof api.upload === 'function') {
        const shape = `${name}.from().upload`
        const upload = () => api.upload(path, bytes, { contentType: type, upsert: false })
        let ok = await tryShape(shape, upload)
        if (!ok && bucketCreate === null && typeof client.createBucket === 'function') {
          // 桶不存在且允许时创建：公开桶，才能测公开地址；探针对象在第 ⑦ 步清理
          const created = await settle(() => client.createBucket(BUCKET, { public: true }))
          const failure = created.ok ? resultError(created.value) : created.error
          bucketCreate = { via: name, ok: !failure, ...(failure ? { error: failure } : {}) }
          if (!failure) ok = await tryShape(`${shape}（建桶后重试）`, upload)
        }
        if (ok) {
          const ms = attempts[attempts.length - 1].ms
          return json({ ok: true, shape, path, contentType: type, bytes: bytes.length, ms, ...(await urlsFor(api, path)), attempts, bucketCreate, notes, ...extra })
        }
      }
      for (const method of ['upload', 'put']) {
        if (typeof client[method] !== 'function') continue
        const shape = `${name}.${method}`
        if (await tryShape(shape, () => client[method](path, bytes, { contentType: type, bucket: BUCKET }))) {
          const ms = attempts[attempts.length - 1].ms
          return json({ ok: true, shape, path, contentType: type, bytes: bytes.length, ms, ...(await urlsFor(client, path)), attempts, bucketCreate, notes, ...extra })
        }
      }
    }
    return json({ ok: false, path, attempts, bucketCreate, notes, ...extra })
  }

  /**
   * 直传：服务端生成 probe/ 路径并签一个上传地址，浏览器拿它直接 PUT 到存储（DATA §28.1）。
   * 地址只在响应里给探针页，不写日志；不经函数，所以视频直传时函数看不到字节（探针页只直传随机图片）。
   */
  async function signUpload(url) {
    const kind = url.searchParams.get('kind')
    if (kind !== 'image' && kind !== 'video') return json({ ok: false, error: { code: 'invalid_kind' } }, 400)
    if (await probeFull()) return tooMany()
    const ext = kind === 'image' ? 'jpg' : 'mp4'
    const path = newPath(ext)
    const { clients, notes } = await storageClients()
    const attempts = []
    let bucketCreate = null

    /** 各形态的返回值里取上传地址与可能单独给出的 token */
    const pick = (value) => {
      const data = value?.data ?? value
      const uploadUrl = typeof data === 'string' ? data : (data?.signedUrl ?? data?.signedURL ?? data?.uploadUrl ?? data?.url ?? null)
      return { uploadUrl: typeof uploadUrl === 'string' ? uploadUrl : null, token: typeof data?.token === 'string' ? data.token : null }
    }
    const trySign = async (shape, call) => {
      const started = now()
      const got = await settle(call)
      let failure = got.ok ? resultError(got.value) : got.error
      const picked = failure ? null : pick(got.value)
      if (!failure && !picked.uploadUrl) failure = { name: 'shape', message: '返回值里没有上传地址' }
      attempts.push({ shape, ok: !failure, ms: Math.max(0, now() - started), ...(failure ? { error: failure } : {}) })
      return failure ? null : picked
    }
    const success = (shape, picked) =>
      json({ ok: true, shape, path, method: 'PUT', contentType: TYPE_BY_EXT[ext], uploadUrl: picked.uploadUrl, token: picked.token, attempts, bucketCreate, notes })

    for (const { name, client } of clients) {
      const api = bucketOf(client)
      if (api && typeof api.createSignedUploadUrl === 'function') {
        const shape = `${name}.from().createSignedUploadUrl`
        const sign = () => api.createSignedUploadUrl(path, { upsert: false })
        let picked = await trySign(shape, sign)
        if (!picked && bucketCreate === null && typeof client.createBucket === 'function') {
          const created = await settle(() => client.createBucket(BUCKET, { public: true }))
          const failure = created.ok ? resultError(created.value) : created.error
          bucketCreate = { via: name, ok: !failure, ...(failure ? { error: failure } : {}) }
          if (!failure) picked = await trySign(`${shape}（建桶后重试）`, sign)
        }
        if (picked) return success(shape, picked)
      }
      for (const method of ['createSignedUploadUrl', 'createPresignedUploadUrl', 'getSignedUploadUrl', 'presignedPutObject', 'presignedPutUrl']) {
        if (typeof client[method] !== 'function') continue
        const shape = `${name}.${method}`
        const picked = await trySign(shape, () => client[method](path, { bucket: BUCKET, contentType: TYPE_BY_EXT[ext], expiresIn: SIGNED_URL_SECONDS }))
        if (picked) return success(shape, picked)
      }
    }
    if (attempts.length === 0) notes.push({ name: 'sign-upload', note: '没有任何客户端带签名上传方法' })
    return json({ ok: false, path, attempts, bucketCreate, notes })
  }

  /** 直传完成后取读回用的公开地址与签名地址（第 ④ 项用） */
  async function urls(url) {
    const path = url.searchParams.get('path') ?? ''
    if (!PROBE_PATH.test(path)) return json({ ok: false, error: { code: 'invalid_path' } }, 400)
    const { apis, notes } = await bucketApis()
    const found = apis.find(({ api }) => typeof api.getPublicUrl === 'function' || typeof api.createSignedUrl === 'function')
    if (!found) return json({ ok: false, error: { code: 'unavailable' }, notes }, 502)
    return json({ ok: true, via: found.name, path, ...(await urlsFor(found.api, path)) })
  }

  async function get(request, url) {
    const path = url.searchParams.get('path') ?? ''
    if (!PROBE_PATH.test(path)) return json({ ok: false, error: { code: 'invalid_path' } }, 400)
    const { apis, notes } = await bucketApis()
    const ext = path.slice(path.lastIndexOf('.') + 1)
    const range = request.headers.get('range')
    const errors = []
    for (const { name, api } of apis) {
      if (range && typeof api.createSignedUrl === 'function') {
        // 带 Range：经签名地址把 Range 如实转发给存储，状态码与范围头原样带回
        const signed = await settle(() => api.createSignedUrl(path, 60))
        const signedUrl = signed.ok ? (signed.value?.data?.signedUrl ?? signed.value?.data?.signedURL ?? null) : null
        if (signedUrl) {
          try {
            const upstream = await fetchImpl(signedUrl, { headers: { range } })
            const headers = new Headers(readBackHeaders(ext, { 'x-probe-via': `${name} signed-url`, 'x-probe-upstream-status': String(upstream.status) }))
            // 内容类型不取上游的（直传时由上传者自定，code B-7），只带范围相关的头
            for (const h of ['content-length', 'content-range', 'accept-ranges']) {
              const v = upstream.headers.get(h)
              if (v !== null) headers.set(h, v)
            }
            return new Response(upstream.body, { status: upstream.status, headers })
          } catch (error) {
            errors.push({ via: `${name} signed-url`, error: errorInfo(error) })
          }
        } else {
          errors.push({ via: `${name} signed-url`, error: signed.ok ? resultError(signed.value) : signed.error })
        }
      }
      if (typeof api.download !== 'function') continue
      const got = await settle(() => api.download(path))
      const failure = got.ok ? resultError(got.value) : got.error
      if (failure) {
        errors.push({ via: `${name} download`, error: failure })
        continue
      }
      const blob = got.value?.data ?? got.value
      if (!blob || typeof blob.arrayBuffer !== 'function') {
        errors.push({ via: `${name} download`, error: { name: 'shape', message: '返回值不是 Blob' } })
        continue
      }
      const bytes = new Uint8Array(await blob.arrayBuffer())
      const headers = readBackHeaders(ext, { 'x-probe-via': `${name} download` })
      if (range) headers['x-probe-range'] = 'ignored'
      return new Response(bytes, { status: 200, headers })
    }
    return json({ ok: false, error: { code: 'unavailable' }, errors, notes }, 502)
  }

  /** probe/ 下的对象名（只认服务端生成的命名） */
  async function listProbe() {
    const { apis, notes } = await bucketApis()
    const errors = []
    for (const { name, api, client } of apis) {
      if (typeof api.list !== 'function') continue
      const got = await settle(() => api.list(PREFIX, { limit: 1000, sortBy: { column: 'name', order: 'asc' } }))
      const failure = got.ok ? resultError(got.value) : got.error
      if (failure) {
        errors.push({ via: name, error: failure })
        continue
      }
      const rows = Array.isArray(got.value?.data) ? got.value.data : Array.isArray(got.value) ? got.value : []
      const items = rows
        .filter((row) => typeof row?.name === 'string' && PROBE_NAME.test(row.name))
        .map((row) => ({ path: `${PREFIX}/${row.name}`, size: row.metadata?.size ?? null, contentType: row.metadata?.mimetype ?? null }))
      return { ok: true, via: name, api, client, items }
    }
    return { ok: false, errors, notes }
  }

  /** probe/ 下已满就拒收；列不出（多半是桶还没建）时放行 */
  async function probeFull() {
    const listed = await listProbe()
    return listed.ok && listed.items.length >= PROBE_OBJECT_MAX
  }

  const tooMany = () =>
    json({ ok: false, error: { code: 'too_many', limit: PROBE_OBJECT_MAX, reason: `探针对象已有 ${PROBE_OBJECT_MAX} 个，先做 ⑦ 清理` } }, 409)

  async function list() {
    const listed = await listProbe()
    if (!listed.ok) return json({ ok: false, errors: listed.errors, notes: listed.notes }, 502)
    return json({ ok: true, via: listed.via, items: listed.items })
  }

  async function remove() {
    const listed = await listProbe()
    if (!listed.ok) return json({ ok: false, errors: listed.errors, notes: listed.notes }, 502)
    const paths = listed.items.map((item) => item.path).filter((p) => PROBE_PATH.test(p))
    let removed = 0
    if (paths.length > 0) {
      if (typeof listed.api.remove !== 'function') return json({ ok: false, error: { code: 'no_remove' } }, 502)
      const got = await settle(() => listed.api.remove(paths))
      const failure = got.ok ? resultError(got.value) : got.error
      if (failure) return json({ ok: false, via: listed.via, error: failure }, 502)
      removed = Array.isArray(got.value?.data) ? got.value.data.length : paths.length
    }
    // 对象清空后连 gs-probe 桶一起删（DATA §28.2）；删不掉如实报告，由用户在控制台删
    let bucketDelete
    if (typeof listed.client?.deleteBucket === 'function') {
      const got = await settle(() => listed.client.deleteBucket(BUCKET))
      const failure = got.ok ? resultError(got.value) : got.error
      bucketDelete = { ok: !failure, ...(failure ? { error: failure } : {}) }
    } else {
      bucketDelete = { ok: false, error: { name: 'missing', message: '无 deleteBucket' } }
    }
    return json({ ok: true, via: listed.via, removed, bucketDelete })
  }

  // ---- 视频去位置（不存任何东西）

  async function scan(request) {
    const read = await readUpload(request)
    if (read.failure) return read.failure
    const before = scanSummary(read.bytes)
    let after
    let removed = null
    let bytesAfter = null
    try {
      const stripped = stripVideoLocation(read.bytes)
      removed = stripped.removed
      bytesAfter = stripped.bytes.length
      after = scanSummary(stripped.bytes)
    } catch (error) {
      if (!(error instanceof VideoMetaError)) throw error
      after = { ok: false, error: error.code }
    }
    return json({ ok: after.ok, before, after, removed, bytesBefore: read.bytes.length, bytesAfter, sameLength: bytesAfter === read.bytes.length })
  }

  async function strip(request) {
    const read = await readUpload(request)
    if (read.failure) return read.failure
    try {
      const stripped = stripVideoLocation(read.bytes)
      return new Response(stripped.bytes, {
        status: 200,
        headers: {
          'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'content-type': sniff(stripped.bytes, 'video').type,
          'x-probe-removed': String(stripped.removed.length),
        },
      })
    } catch (error) {
      if (!(error instanceof VideoMetaError)) throw error
      return json({ ok: false, error: { code: error.code, reason: error.message } }, 400)
    }
  }

  // ---- ⑧ 数据库存图（DATA §29.4）

  const CHUNK_KB = [64, 128, 256, 512]
  const PROBE_CHUNKS = 3

  /** 大块随机字节：随机源一次最多给 64KB */
  function bigRandom(size) {
    const out = new Uint8Array(size)
    for (let i = 0; i < size; i += 65536) out.set(randomBytes(Math.min(65536, size - i)), i)
    return out
  }

  /** settle 的结果，或 supabase 风格结果里的 error */
  const failureOf = (got) => (got.ok ? resultError(got.value) : got.error)

  /** POST /_probe/db/chunks?kb=…：随机字节按该档写 3 块（base64）再读回比对；行留到 ⑧ 的清理 */
  async function dbChunks(url) {
    const kb = Number(url.searchParams.get('kb'))
    if (!CHUNK_KB.includes(kb)) return json({ ok: false, error: { code: 'bad_size', allowed: CHUNK_KB } }, 400)
    const size = kb * 1024
    const id = newUuid(randomBytes)
    const parts = Array.from({ length: PROBE_CHUNKS }, () => bigRandom(size))
    const meta = {
      id, uploader_id: `probe-${toHex(randomBytes(4))}`, content_type: 'application/octet-stream', width: 1, height: 1,
      bytes: size * PROBE_CHUNKS, chunk_bytes: size, chunk_count: PROBE_CHUNKS, status: 'probe', post_id: null,
      created_at: new Date(now()).toISOString(), claimed_at: null,
    }
    const metaFailure = failureOf(await settle(() => db.from('post_images').insert(meta)))
    if (metaFailure) return json({ ok: false, kb, step: 'meta', error: metaFailure }, 502)
    const writes = []
    const writeStarted = now()
    for (let seq = 0; seq < PROBE_CHUNKS; seq += 1) {
      const data = bytesToBase64(parts[seq])
      const started = now()
      const failure = failureOf(await settle(() => db.from('post_image_chunks').insert({ image_id: id, seq, data })))
      writes.push({ seq, ms: Math.max(0, now() - started), base64Chars: data.length, ...(failure ? { error: failure } : {}) })
      if (failure) return json({ ok: false, kb, step: 'write', writes }, 502)
    }
    const writeMs = Math.max(0, now() - writeStarted)
    const readStarted = now()
    const read = await settle(() =>
      db.from('post_image_chunks').select('seq,data').eq('image_id', id).order('seq', { ascending: true }).limit(PROBE_CHUNKS + 1))
    const readMs = Math.max(0, now() - readStarted)
    const readFailure = failureOf(read)
    if (readFailure) return json({ ok: false, kb, step: 'read', writeMs, readMs, error: readFailure }, 502)
    const rows = Array.isArray(read.value?.data) ? read.value.data : []
    const same = rows.length === PROBE_CHUNKS && rows.every((row, seq) => {
      const back = Number(row.seq) === seq ? base64ToBytes(row.data) : null
      return back !== null && back.length === size && back.every((b, i) => b === parts[seq][i])
    })
    return json({ ok: same, kb, chunks: PROBE_CHUNKS, writeMs, readMs, rowsBack: rows.length, same })
  }

  /** GET /_probe/db/image?id=…：按正式读取的同一函数读回一张还没挂到帖子上的图，只回长度与摘要（不回图） */
  async function dbImage(url) {
    const id = url.searchParams.get('id')
    if (!images || !isUuid(id)) return json({ ok: false, error: { code: 'bad_id' } }, 400)
    const metaGot = await settle(() => images.store.imageById(id))
    if (!metaGot.ok) return json({ ok: false, step: 'meta', error: metaGot.error }, 502)
    const meta = metaGot.value
    if (!meta || (meta.status !== 'ready' && meta.status !== 'attached')) return json({ ok: false, error: { code: 'not_found' } }, 404)
    const started = now()
    const got = await settle(() => images.imageBytes(meta))
    const readMs = Math.max(0, now() - started)
    if (!got.ok || !got.value) return json({ ok: false, step: 'read', readMs, error: got.ok ? { code: 'corrupt' } : got.error }, 502)
    const sha256 = toHex(await crypto.subtle.digest('SHA-256', got.value)).slice(0, 16)
    return json({ ok: true, bytes: got.value.length, sha256, readMs, contentType: meta.content_type, chunks: Number(meta.chunk_count) })
  }

  /** POST /_probe/db/clean，体 { ids?: [...] }：删全部 probe 行；ids 里只删还没挂到帖子上的（pending、ready） */
  async function dbClean(request) {
    if (!images) return json({ ok: false, error: { code: 'no_images' } }, 500)
    const { bytes } = await readBody(request, 4096)
    let ids = []
    try {
      const parsed = bytes.length ? JSON.parse(new TextDecoder().decode(bytes)) : {}
      if (Array.isArray(parsed?.ids)) ids = parsed.ids.filter(isUuid).slice(0, 10)
    } catch {
      return json({ ok: false, error: { code: 'bad_body' } }, 400)
    }
    let removed = 0
    const errors = []
    const drop = async (id) => {
      const got = await settle(() => images.dropImage(id))
      if (got.ok) removed += 1
      else errors.push(got.error)
    }
    for (let round = 0; round < 10; round += 1) {
      const listed = await settle(() => db.from('post_images').select('id').eq('status', 'probe').limit(50))
      const failure = failureOf(listed)
      if (failure) {
        errors.push(failure)
        break
      }
      const rows = Array.isArray(listed.value?.data) ? listed.value.data : []
      if (rows.length === 0) break
      for (const row of rows) await drop(row.id)
      if (errors.length > 0) break
    }
    for (const id of ids) {
      const got = await settle(() => images.store.imageById(id))
      if (got.ok && got.value && (got.value.status === 'pending' || got.value.status === 'ready')) await drop(id)
    }
    const left = await settle(() => db.from('post_images').select('id').eq('status', 'probe').limit(50))
    const leftRows = left.ok && Array.isArray(left.value?.data) ? left.value.data.length : null
    return json({ ok: errors.length === 0 && leftRows === 0, removed, left: leftRows, ...(errors.length ? { errors } : {}) })
  }

  // ---- 分派：未知子路由返回 null，由 routes.mjs 按未知路由处理

  return async function probe(request, parts) {
    const method = request.method
    const url = new URL(request.url)
    const [a, b] = parts
    const n = parts.length
    if (n === 0 && method === 'GET') return page()
    if (a === 'platform' && n === 1 && method === 'GET') return platformInfo()
    if (a === 'echo' && n === 1 && method === 'POST') return echo(request)
    if (a === 'scan' && n === 1 && method === 'POST') return scan(request)
    if (a === 'strip' && n === 1 && method === 'POST') return strip(request)
    if (a === 'db' && n === 2) {
      if (b === 'chunks' && method === 'POST') return dbChunks(url)
      if (b === 'image' && method === 'GET') return dbImage(url)
      if (b === 'clean' && method === 'POST') return dbClean(request)
    }
    if (a === 'storage' && n === 2) {
      if (b === 'put' && method === 'POST') return put(request, url)
      if (b === 'sign-upload' && method === 'POST') return signUpload(url)
      if (b === 'urls' && method === 'GET') return urls(url)
      if (b === 'get' && method === 'GET') return get(request, url)
      if (b === 'list' && method === 'GET') return list()
      if (b === 'remove' && method === 'POST') return remove()
    }
    return null
  }
}

// ---------------------------------------------------------------- 探针页（自带脚本与样式，不引外部资源）

function page() {
  return new Response(PAGE, {
    status: 200,
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
      'x-robots-tag': 'noindex',
      'content-security-policy':
        "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src *; media-src * blob:; img-src * data: blob:",
    },
  })
}

// 页面脚本不用模板字符串，避免与外层模板字面量冲突
const PAGE = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>存储探针</title>
<style>
  :root { color-scheme: light dark; --bg: #fafaf9; --fg: #1c1917; --muted: #78716c; --line: #e7e5e4; --ok: #15803d; --bad: #b91c1c; }
  @media (prefers-color-scheme: dark) { :root { --bg: #1c1917; --fg: #f5f5f4; --muted: #a8a29e; --line: #44403c; --ok: #4ade80; --bad: #f87171; } }
  body { margin: 0; padding: 16px; background: var(--bg); color: var(--fg); font: 15px/1.5 system-ui, -apple-system, sans-serif; }
  main { max-width: 720px; margin: 0 auto; }
  h1 { font-size: 20px; margin: 0 0 4px; }
  p.hint { color: var(--muted); margin: 0 0 16px; font-size: 13px; }
  section { border-top: 1px solid var(--line); padding: 12px 0; }
  button { font: inherit; padding: 8px 14px; border-radius: 8px; border: 1px solid var(--line); background: transparent; color: var(--fg); cursor: pointer; }
  button:disabled { opacity: .5; cursor: progress; }
  label { display: block; font-size: 13px; color: var(--muted); margin: 8px 0 4px; }
  input[type=file] { max-width: 100%; }
  pre { white-space: pre-wrap; word-break: break-all; font-size: 12px; background: rgba(127,127,127,.08); padding: 8px; border-radius: 6px; max-height: 320px; overflow: auto; }
  .ok { color: var(--ok); } .bad { color: var(--bad); }
  #stage video { width: 160px; margin: 4px 4px 0 0; }
  #copy { position: sticky; top: 8px; float: right; background: var(--bg); }
</style>
</head>
<body>
<main>
  <button id="copy" type="button">复制全部结果</button>
  <h1>存储探针</h1>
  <p class="hint">只在 dev 时存在。按顺序点 ①–⑨（⑧ ⑨ 与 ①–⑦ 互不依赖，可以单独做），最后「复制全部结果」发给负责人。页面不显示任何坐标。</p>
  <section><button type="button" data-run="platform">① 平台能力</button><pre id="out-platform"></pre></section>
  <section><button type="button" data-run="limit">② 请求体上限</button><pre id="out-limit"></pre></section>
  <section>
    <label for="video3">③ 先选一段视频（可选，写入前会先去位置）；之后还会试一次「直传」：浏览器拿签名上传地址直接 PUT 一张随机图</label><input id="video3" type="file" accept="video/*">
    <p><button type="button" data-run="put">③ 存储写入</button></p>
    <p><button type="button" data-copy="public">复制公开地址</button> <button type="button" data-copy="signed">复制签名地址</button> <button type="button" data-copy="function">复制经函数地址</button></p>
    <p class="hint">这三个按钮把 ③ 写入的图片的原始地址只放进剪贴板，不进结果、不进「复制全部结果」，也不要贴给负责人；签名地址 10 分钟后过期，过期就重做 ③。</p>
    <p id="manual-copy" hidden><label for="manual-url">剪贴板不可用，请手动复制（1 分钟后自动清空）</label><input id="manual-url" type="text" readonly style="width:100%"></p>
    <pre id="out-put"></pre>
  </section>
  <section><button type="button" data-run="read">④ 读回</button><pre id="out-read"></pre></section>
  <section><button type="button" data-run="play">⑤ 播放与拖动</button><pre id="out-play"></pre></section>
  <section>
    <label for="video6">⑥ 选一段手机拍的视频</label><input id="video6" type="file" accept="video/*">
    <p><button type="button" data-run="strip">⑥ 真机视频去位置</button></p><pre id="out-strip"></pre>
  </section>
  <section><button type="button" data-run="clean">⑦ 清理</button><pre id="out-clean"></pre></section>
  <section>
    <p class="hint">⑧ 需要本浏览器先在本站首页进入过一次（用它的访客身份传一张约 300KB 的测试图，读回后自动删掉，不发帖）。</p>
    <button type="button" data-run="db">⑧ 数据库存图</button><pre id="out-db"></pre>
  </section>
  <section><button type="button" data-run="speed">⑨ 上传速度复测</button><pre id="out-speed"></pre></section>
  <div id="stage"></div>
</main>
<script>
(function () {
  'use strict';
  var base = location.pathname.replace(/\\/+$/, '');
  var results = [];
  var state = { image: null, video: null, direct: null };

  // 地址只保留 origin、路径段数与最后一段的扩展名（code B-8：有的平台把令牌放在路径里）
  function redact(url) {
    var m = /^(https?:\\/\\/)(?:[^\\/?#@]*@)?([^\\/?#]+)([^?#]*)/i.exec(url);
    if (!m) return url;
    // 已经去敏过的（结果会先后经过 redactPut 与 record 两次 scrub）原样返回
    if (m[3].indexOf('/…(') === 0) return url;
    var segs = m[3].split('/').filter(Boolean);
    var last = segs.length ? segs[segs.length - 1] : '';
    var dot = last.lastIndexOf('.');
    var ext = dot > 0 && /^[A-Za-z0-9]{1,5}$/.test(last.slice(dot + 1)) ? last.slice(dot) : '';
    return m[1] + m[2] + '/…(' + segs.length + ' 段)' + ext + (url.length > m[0].length ? '?…' : '');
  }
  var URL_IN_TEXT = /https?:\\/\\/[^\\s"'<>]+/gi;
  var SECRET_KEY = /^(token|signature|sig|apikey|api_key|authorization|secret|password|credential)$/i;
  // 记录与复制前把任意层级里的地址去敏，令牌类字段的值换成 …
  function scrub(value) {
    if (typeof value === 'string') return value.replace(URL_IN_TEXT, redact);
    if (Array.isArray(value)) return value.map(scrub);
    if (value && typeof value === 'object') {
      var out = {};
      Object.keys(value).forEach(function (k) { out[k] = SECRET_KEY.test(k) && value[k] !== null ? '…' : scrub(value[k]); });
      return out;
    }
    return value;
  }
  function clock() { return (window.performance && performance.now) ? performance.now() : Date.now(); }
  function record(id, item, ok, ms, detail) {
    var entry = { item: item, ok: ok, ms: Math.round(ms), detail: scrub(detail) };
    results.push(entry);
    var el = document.getElementById('out-' + id);
    el.className = ok ? 'ok' : 'bad';
    el.textContent = (el.textContent ? el.textContent + '\\n' : '') + JSON.stringify(entry, null, 2);
  }
  function clear(id) { var el = document.getElementById('out-' + id); el.textContent = ''; el.className = ''; }
  function errText(e) { return String((e && e.message) || e).replace(/\\?\\S*/g, '?…').slice(0, 300); }

  function randomBytes(n) {
    var out = new Uint8Array(n);
    for (var i = 0; i < n; i += 65536) crypto.getRandomValues(out.subarray(i, Math.min(n, i + 65536)));
    return out;
  }

  function fetchJson(url, init) {
    var started = clock();
    return fetch(url, init).then(function (res) {
      return res.text().then(function (text) {
        var body = null;
        try { body = JSON.parse(text); } catch (e) { body = { text: text.slice(0, 300) }; }
        return { status: res.status, ok: res.ok, body: body, ms: clock() - started };
      });
    });
  }

  function post(path, body, type) {
    return fetchJson(base + path, { method: 'POST', headers: { 'content-type': type || 'application/octet-stream' }, body: body });
  }

  function redactPut(body) { return scrub(body); }

  // ① 平台能力
  function runPlatform() {
    clear('platform');
    return fetchJson(base + '/platform').then(function (r) {
      record('platform', '平台能力', r.ok, r.ms, { status: r.status, body: r.body });
    });
  }

  // ② 请求体上限：1、5、10、20、50MB，第一次失败就停
  function runLimit() {
    clear('limit');
    var sizes = [1, 5, 10, 20, 50];
    var steps = [];
    var started = clock();
    function next(i) {
      if (i >= sizes.length) return Promise.resolve(true);
      var mb = sizes[i];
      var bytes = randomBytes(mb * 1048576);
      var t = clock();
      return fetch(base + '/echo', { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: bytes })
        .then(function (res) {
          return res.text().then(function (text) {
            var body = null;
            try { body = JSON.parse(text); } catch (e) { body = { text: text.slice(0, 200) }; }
            var ok = res.status === 200 && body && body.bytes === bytes.length && !body.truncated;
            steps.push({ mb: mb, status: res.status, ok: ok, ms: Math.round(clock() - t), serverBytes: body && body.bytes, truncated: body && body.truncated, serverMs: body && body.ms });
            return ok ? next(i + 1) : false;
          });
        }, function (e) {
          steps.push({ mb: mb, status: null, ok: false, ms: Math.round(clock() - t), error: errText(e) });
          return false;
        });
    }
    return next(0).then(function (allOk) {
      var passed = steps.filter(function (s) { return s.ok; });
      record('limit', '请求体上限', allOk, clock() - started, { maxOkMb: passed.length ? passed[passed.length - 1].mb : 0, steps: steps });
    });
  }

  // ③ 存储写入：约 200KB 随机 JPEG 字节，再写用户选的视频
  function fakeJpeg() {
    var bytes = randomBytes(200 * 1024);
    bytes.set([0xff, 0xd8, 0xff, 0xdb], 0);
    bytes.set([0xff, 0xd9], bytes.length - 2);
    return bytes;
  }
  function runPut() {
    clear('put');
    return post('/storage/put?kind=image', fakeJpeg()).then(function (r) {
      if (r.ok && r.body && r.body.ok) state.image = r.body;
      record('put', '存储写入：图片', !!(r.ok && r.body && r.body.ok), r.ms, { status: r.status, body: redactPut(r.body) });
      var file = document.getElementById('video3').files[0];
      if (!file) { record('put', '存储写入：视频', false, 0, { skipped: '没选视频' }); return; }
      return post('/storage/put?kind=video', file, file.type || 'application/octet-stream').then(function (v) {
        if (v.ok && v.body && v.body.ok) state.video = v.body;
        record('put', '存储写入：视频', !!(v.ok && v.body && v.body.ok), v.ms, { status: v.status, fileBytes: file.size, body: redactPut(v.body) });
      });
    }).then(runDirect);
  }

  // ③ 直传：服务端签上传地址，浏览器直接 PUT 一张随机图到存储（不经函数），再取读回地址
  function runDirect() {
    var started = clock();
    return post('/storage/sign-upload?kind=image', new Uint8Array(0)).then(function (s) {
      var signed = s.body && s.body.ok ? s.body : null;
      if (!signed) {
        record('put', '直传：签上传地址', false, s.ms, { status: s.status, body: redactPut(s.body) });
        return;
      }
      var t = clock();
      var bytes = fakeJpeg();
      return fetch(signed.uploadUrl, { method: signed.method || 'PUT', headers: { 'content-type': signed.contentType || 'image/jpeg' }, body: bytes }).then(function (res) {
        return res.text().then(function (text) {
          return { status: res.status, ok: res.ok, corsOrNetwork: false, body: text.replace(/\\?\\S*/g, '?…').slice(0, 300) };
        });
      }, function (e) {
        // 浏览器不区分 CORS 拒绝与网络错误：都是 TypeError，状态码拿不到
        return { status: null, ok: false, corsOrNetwork: true, error: errText(e) };
      }).then(function (putResult) {
        putResult.ms = Math.round(clock() - t);
        putResult.bytes = bytes.length;
        if (!putResult.ok) {
          record('put', '直传：浏览器 PUT', false, clock() - started, { sign: redactPut(signed), put: putResult });
          return;
        }
        return fetchJson(base + '/storage/urls?path=' + encodeURIComponent(signed.path)).then(function (u) {
          if (u.body && u.body.ok) state.direct = u.body;
          record('put', '直传：浏览器 PUT', true, clock() - started, { sign: redactPut(signed), put: putResult, urls: redactPut(u.body) });
        });
      });
    });
  }

  function readPaths(target) {
    return [
      ['公开地址', target.publicUrl],
      ['签名地址', target.signedUrl],
      ['经函数', base + '/storage/get?path=' + encodeURIComponent(target.path)],
    ];
  }

  // ④ 读回：三条路各 fetch 一次，再各发一次 Range: bytes=0-99
  function headersOf(res) {
    var out = {};
    ['content-type', 'content-length', 'accept-ranges', 'content-range', 'x-probe-via', 'x-probe-upstream-status', 'x-probe-range'].forEach(function (h) {
      var v = res.headers.get(h);
      if (v !== null) out[h] = v;
    });
    return out;
  }
  function probeRead(label, url) {
    if (!url) return Promise.resolve({ path: label, ok: false, error: '没有地址' });
    var started = clock();
    var plain = fetch(url).then(function (res) {
      var info = { status: res.status, headers: headersOf(res) };
      if (res.body && res.body.cancel) res.body.cancel();
      return info;
    }, function (e) { return { error: errText(e) }; });
    return plain.then(function (p) {
      return fetch(url, { headers: { range: 'bytes=0-99' } }).then(function (res) {
        return res.arrayBuffer().then(function (buf) {
          return { status: res.status, is206: res.status === 206, bodyBytes: buf.byteLength, headers: headersOf(res) };
        });
      }, function (e) { return { error: errText(e) }; }).then(function (ranged) {
        return { path: label, ok: p.status === 200 && ranged.is206 === true, ms: Math.round(clock() - started), plain: p, range: ranged };
      });
    });
  }
  function readTarget(label, target) {
    var started = clock();
    var rows = [];
    return readPaths(target).reduce(function (p, item) {
      return p.then(function () { return probeRead(item[0], item[1]).then(function (r) { rows.push(r); }); });
    }, Promise.resolve()).then(function () {
      record('read', label, rows.some(function (r) { return r.ok; }), clock() - started, rows);
    });
  }
  function runRead() {
    clear('read');
    var target = state.video || state.image;
    if (!target && !state.direct) { record('read', '读回', false, 0, { skipped: '先做 ③' }); return Promise.resolve(); }
    var first = target ? readTarget('读回：经函数写入的' + (state.video ? '视频' : '图片'), target) : Promise.resolve();
    return first.then(function () {
      if (state.direct) return readTarget('读回：直传的图片', state.direct);
      record('read', '读回：直传的图片', false, 0, { skipped: '③ 的直传没成功' });
    });
  }

  // ⑤ 播放与拖动
  function ranges(tr) {
    var out = [];
    for (var i = 0; i < tr.length; i += 1) out.push([Math.round(tr.start(i) * 100) / 100, Math.round(tr.end(i) * 100) / 100]);
    return out;
  }
  function playCheck(src) {
    return new Promise(function (resolve) {
      var v = document.createElement('video');
      v.muted = true; v.playsInline = true; v.preload = 'auto'; v.controls = true;
      v.setAttribute('playsinline', '');
      document.getElementById('stage').appendChild(v);
      var out = { loaded: false, seeked: false };
      var started = clock();
      var finished = false;
      var timer = setTimeout(function () { done({ timeout: true }); }, 20000);
      function done(extra) {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        out.readyState = v.readyState;
        out.currentTime = Math.round(v.currentTime * 100) / 100;
        out.duration = Number.isFinite(v.duration) ? Math.round(v.duration * 100) / 100 : String(v.duration);
        out.seekable = ranges(v.seekable);
        out.mediaError = v.error ? v.error.code : null;
        out.ms = Math.round(clock() - started);
        for (var k in extra) out[k] = extra[k];
        resolve(out);
      }
      v.addEventListener('loadeddata', function () {
        out.loaded = true;
        v.addEventListener('seeked', function () { out.seeked = true; done({}); }, { once: true });
        v.currentTime = Number.isFinite(v.duration) ? v.duration / 2 : 0;
      }, { once: true });
      v.addEventListener('error', function () { done({}); }, { once: true });
      v.src = src;
      v.load();
    });
  }
  function runPlay() {
    clear('play');
    if (!state.video) { record('play', '播放与拖动', false, 0, { skipped: '先在 ③ 写入一段视频' }); return Promise.resolve(); }
    var started = clock();
    var rows = [];
    return readPaths(state.video).reduce(function (p, item) {
      return p.then(function () {
        if (!item[1]) { rows.push({ path: item[0], ok: false, error: '没有地址' }); return; }
        return playCheck(item[1]).then(function (r) { r.path = item[0]; r.ok = r.loaded && r.seeked; rows.push(r); });
      });
    }, Promise.resolve()).then(function () {
      record('play', '播放与拖动', rows.some(function (r) { return r.ok; }), clock() - started, rows);
    });
  }

  // ⑥ 真机视频去位置：scan 看前后结果（只有盒子路径与类别），strip 的结果本地播放与拖动
  function runStrip() {
    clear('strip');
    var file = document.getElementById('video6').files[0];
    if (!file) { record('strip', '真机视频去位置', false, 0, { skipped: '没选视频' }); return Promise.resolve(); }
    var started = clock();
    return post('/scan', file, file.type || 'application/octet-stream').then(function (s) {
      return fetch(base + '/strip', { method: 'POST', headers: { 'content-type': file.type || 'application/octet-stream' }, body: file }).then(function (res) {
        if (!res.ok) {
          return res.text().then(function (t) {
            record('strip', '真机视频去位置', false, clock() - started, { fileType: file.type, fileBytes: file.size, scan: s.body, strip: { status: res.status, body: t.slice(0, 300) } });
          });
        }
        return res.blob().then(function (blob) {
          var url = URL.createObjectURL(blob);
          return playCheck(url).then(function (play) {
            var ok = !!(s.body && s.body.ok && s.body.sameLength && blob.size === file.size && play.loaded && play.seeked);
            record('strip', '真机视频去位置', ok, clock() - started, {
              fileType: file.type, fileBytes: file.size, scan: s.body,
              strip: { status: res.status, bytes: blob.size, removed: res.headers.get('x-probe-removed') }, play: play,
            });
          });
        });
      });
    });
  }

  // ⑦ 清理
  function runClean() {
    clear('clean');
    return post('/storage/remove', new Uint8Array(0)).then(function (r) {
      return fetchJson(base + '/storage/list').then(function (l) {
        var left = l.body && Array.isArray(l.body.items) ? l.body.items.length : null;
        var bucketGone = !!(r.body && r.body.bucketDelete && r.body.bucketDelete.ok);
        record('clean', '清理', !!(r.ok && r.body && r.body.ok && (left === 0 || bucketGone)), r.ms + l.ms, { remove: r.body, bucketDeleted: bucketGone, left: left, list: l.body });
        state.image = null; state.video = null; state.direct = null;
      });
    });
  }

  // ③ 下的复制地址按钮（code C-2）：原始地址只写剪贴板，结果里只记复制了哪一个
  function rawUrl(which) {
    var t = state.image || state.direct;
    if (!t) return null;
    if (which === 'public') return t.publicUrl || null;
    if (which === 'signed') return t.signedUrl || null;
    return location.origin + base + '/storage/get?path=' + encodeURIComponent(t.path);
  }
  var manualTimer = null;
  function showManual(url) {
    var wrap = document.getElementById('manual-copy');
    var input = document.getElementById('manual-url');
    wrap.hidden = false;
    input.value = url;
    input.focus();
    input.select();
    clearTimeout(manualTimer);
    manualTimer = setTimeout(function () { input.value = ''; wrap.hidden = true; }, 60000);
  }
  Array.prototype.forEach.call(document.querySelectorAll('button[data-copy]'), function (button) {
    button.addEventListener('click', function () {
      var which = button.getAttribute('data-copy');
      var url = rawUrl(which);
      if (!url) { record('put', '复制地址', false, 0, { which: which, error: '没有这个地址，先做 ③' }); return; }
      var write = navigator.clipboard && navigator.clipboard.writeText ? navigator.clipboard.writeText(url) : Promise.reject();
      write.then(function () {
        record('put', '复制地址', true, 0, { which: which, via: 'clipboard' });
      }, function () {
        showManual(url);
        record('put', '复制地址', true, 0, { which: which, via: 'manual' });
      });
    });
  });

  // ⑧ 数据库存图：64/128/256/512KB 一块各写 3 块读回（第一次失败就停）→ 完整上传一张约 300KB 的图并读回 → 清掉探针写的行
  function sha16(bytes) {
    return crypto.subtle.digest('SHA-256', bytes).then(function (buf) {
      return Array.prototype.map.call(new Uint8Array(buf), function (b) { return (b < 16 ? '0' : '') + b.toString(16); }).join('').slice(0, 16);
    });
  }
  // 结构合法、内容随机的 JPEG（只有 APP0、SOF0、SOS，熵编码区不含 0xFF），服务端只看结构、不解码
  function fakeJpegOf(n) {
    var head = [0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00,
      0xff, 0xc0, 0x00, 0x11, 0x08, 0x03, 0x20, 0x04, 0x38, 0x03, 0x01, 0x22, 0x00, 0x02, 0x11, 0x01, 0x03, 0x11, 0x01,
      0xff, 0xda, 0x00, 0x0c, 0x03, 0x01, 0x00, 0x02, 0x11, 0x03, 0x11, 0x00, 0x3f, 0x00];
    var bytes = randomBytes(n);
    for (var i = 0; i < n; i += 1) if (bytes[i] === 0xff) bytes[i] = 0xfe;
    bytes.set(head, 0);
    bytes.set([0xff, 0xd9], n - 2);
    return bytes;
  }
  function identity() {
    try {
      var id = localStorage.getItem('gs.visitorId');
      var key = localStorage.getItem('gs.visitorKey');
      return id && key ? { id: id, key: key } : null;
    } catch (e) { return null; }
  }
  function runDb() {
    clear('db');
    var sizes = [64, 128, 256, 512];
    var steps = [];
    var started = clock();
    function next(i) {
      if (i >= sizes.length) return Promise.resolve();
      var t = clock();
      return post('/db/chunks?kb=' + sizes[i], new Uint8Array(0)).then(function (r) {
        var ok = !!(r.ok && r.body && r.body.ok);
        steps.push({ kb: sizes[i], status: r.status, ok: ok, ms: Math.round(clock() - t), body: r.body });
        return ok ? next(i + 1) : null;
      });
    }
    var uploadedId = null;
    return next(0).then(function () {
      var passed = steps.filter(function (s) { return s.ok; });
      record('db', '数据库存图：分块', passed.length > 0, clock() - started, { maxOkKb: passed.length ? passed[passed.length - 1].kb : 0, steps: steps });
      var who = identity();
      if (!who) { record('db', '数据库存图：完整上传与读回', false, 0, { skipped: '本浏览器没有访客身份，先打开本站首页进入一次' }); return; }
      var api = base.replace(/\\/_probe$/, '');
      var bytes = fakeJpegOf(300 * 1024);
      var t0 = clock();
      return sha16(bytes).then(function (sent) {
        return fetch(api + '/post-images', {
          method: 'POST', headers: { 'content-type': 'image/jpeg', 'x-gs-visitor': who.id, 'x-gs-key': who.key }, body: bytes,
        }).then(function (res) {
          return res.text().then(function (text) {
            var body = null;
            try { body = JSON.parse(text); } catch (e) { body = { text: text.slice(0, 200) }; }
            var uploadMs = Math.round(clock() - t0);
            var m = body && typeof body.ref === 'string' ? /([0-9a-f-]{36})$/.exec(body.ref) : null;
            if (res.status !== 201 || !m) {
              record('db', '数据库存图：完整上传与读回', false, clock() - t0, { upload: { status: res.status, ms: uploadMs, body: body } });
              return;
            }
            uploadedId = m[1];
            var t1 = clock();
            return fetchJson(base + '/db/image?id=' + uploadedId).then(function (g) {
              var same = !!(g.body && g.body.sha256 === sent && g.body.bytes === bytes.length);
              record('db', '数据库存图：完整上传与读回', same, clock() - t0, {
                bytes: bytes.length, upload: { status: res.status, ms: uploadMs, width: body.width, height: body.height },
                read: { status: g.status, ms: Math.round(clock() - t1), serverReadMs: g.body && g.body.readMs, chunks: g.body && g.body.chunks }, same: same,
              });
            });
          });
        }, function (e) {
          record('db', '数据库存图：完整上传与读回', false, clock() - t0, { error: errText(e) });
        });
      });
    }).then(function () {
      return post('/db/clean', JSON.stringify({ ids: uploadedId ? [uploadedId] : [] }), 'application/json').then(function (c) {
        record('db', '数据库存图：清理', !!(c.body && c.body.ok), c.ms, { status: c.status, body: c.body });
      });
    });
  }

  // ⑨ 上传速度复测：200KB、1MB 各发一次 echo（只经函数、不写库），对照 ② 与 ⑧ 区分平台慢还是网络慢
  function runSpeed() {
    clear('speed');
    var sizes = [200 * 1024, 1024 * 1024];
    var steps = [];
    var started = clock();
    return sizes.reduce(function (p, size) {
      return p.then(function () {
        var t = clock();
        return post('/echo', randomBytes(size)).then(function (r) {
          var ms = Math.round(clock() - t);
          steps.push({ bytes: size, status: r.status, ok: !!(r.body && r.body.bytes === size), ms: ms, kbPerSec: ms > 0 ? Math.round(size / 1024 / (ms / 1000)) : null, serverMs: r.body && r.body.ms });
        }, function (e) {
          steps.push({ bytes: size, ok: false, error: errText(e) });
        });
      });
    }, Promise.resolve()).then(function () {
      record('speed', '上传速度复测', steps.every(function (s) { return s.ok; }), clock() - started, { steps: steps });
    });
  }

  var runners = { platform: runPlatform, limit: runLimit, put: runPut, read: runRead, play: runPlay, strip: runStrip, clean: runClean, db: runDb, speed: runSpeed };
  Array.prototype.forEach.call(document.querySelectorAll('button[data-run]'), function (button) {
    button.addEventListener('click', function () {
      var id = button.getAttribute('data-run');
      button.disabled = true;
      Promise.resolve().then(runners[id]).catch(function (e) {
        record(id, id, false, 0, { error: errText(e) });
      }).then(function () { button.disabled = false; });
    });
  });

  document.getElementById('copy').addEventListener('click', function () {
    var text = JSON.stringify(results, null, 2);
    var button = this;
    function fallback() {
      var area = document.createElement('textarea');
      area.value = text; document.body.appendChild(area); area.select();
      try { document.execCommand('copy'); } catch (e) { /* 用户手动复制 */ }
      document.body.removeChild(area);
    }
    (navigator.clipboard && navigator.clipboard.writeText ? navigator.clipboard.writeText(text) : Promise.reject()).catch(fallback).then(function () {
      button.textContent = '已复制 ' + results.length + ' 项';
      setTimeout(function () { button.textContent = '复制全部结果'; }, 1500);
    });
  });
})();
</script>
</body>
</html>
`
