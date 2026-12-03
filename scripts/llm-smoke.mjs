/**
 * V1.3-4c DeepSeek 真 Key 冒烟（在 api 容器内运行，经 stdin 送入，不进 CI / E2E）。
 *
 * - 只用容器自身的 GS_LLM_* 环境变量；绝不打印 Key、请求头或完整响应；
 * - 请求体是一条写死的合成公开帖子，与 suggestSignal.service 同一 Prompt 结构，零用户数据、零坐标；
 * - 输出：HTTP 状态、模型、耗时、JSON 是否可解析、建议切片——足以判断 Key / 余额 / 出网 / 模型名是否正确。
 */
const key = (process.env.GS_LLM_API_KEY ?? '').trim()
const base = (process.env.GS_LLM_BASE_URL ?? 'https://api.deepseek.com').trim().replace(/\/+$/, '')
const model = (process.env.GS_LLM_MODEL ?? 'deepseek-flash').trim()
const timeoutMs = Number(process.env.GS_LLM_TIMEOUT_MS ?? 6000) || 6000

if (!key) {
  console.log(JSON.stringify({ ok: false, reason: 'GS_LLM_API_KEY 未配置（api 会走本地规则降级）' }))
  process.exit(2)
}

const started = Date.now()
try {
  const res = await fetch(`${base}/chat/completions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
    body: JSON.stringify({
      model,
      temperature: 0.4,
      max_tokens: 180,
      response_format: { type: 'json_object' },
      messages: [
        {
          role: 'system',
          content:
            '你是同城即时线下约伴助手。根据公开帖子内容，输出严格 JSON：{"slice":"fresh-air|coffee|meal|basketball|badminton|gaming|other","note":"不超过40字的自然中文约伴一句话，不含联系方式与敏感词","need":1到4整数,"ttlMinutes":15|30|60|120}。严禁输出额外说明。',
        },
        {
          role: 'user',
          content: JSON.stringify({
            title: '下班想打会儿羽毛球',
            text: '体育馆还有场地，水平一般，来两个人一起练练。',
            tags: ['羽毛球'],
            currentSlice: 'badminton',
            placeLabel: '公开地名示例',
          }),
        },
      ],
    }),
    signal: AbortSignal.timeout(timeoutMs),
  })
  const latencyMs = Date.now() - started
  let jsonOk = false
  let slice = null
  if (res.ok) {
    const payload = await res.json()
    try {
      const parsed = JSON.parse(payload?.choices?.[0]?.message?.content ?? '')
      jsonOk = true
      slice = typeof parsed.slice === 'string' ? parsed.slice : null
    } catch {
      jsonOk = false
    }
  }
  console.log(JSON.stringify({ ok: res.ok && jsonOk, status: res.status, model, latencyMs, timeoutMs, jsonOk, slice }))
  process.exit(res.ok && jsonOk ? 0 : 1)
} catch (err) {
  const name = err instanceof Error ? err.name : 'Error'
  console.log(JSON.stringify({ ok: false, reason: name === 'TimeoutError' ? `超时（>${timeoutMs}ms）` : `网络错误：${name}`, model }))
  process.exit(1)
}
