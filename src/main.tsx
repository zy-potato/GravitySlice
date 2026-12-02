import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from '@/app/App'
import '@/styles/index.css'

// V1.3-2：api 模式极轻量客户端错误同域脱敏上报（零第三方 SDK、首包 < 0.2KB、单会话限 5 条）
if (import.meta.env.VITE_DATA_MODE === 'api' && typeof window !== 'undefined') {
  let sent = 0
  const report = (kind: 'error' | 'unhandledrejection', message: string, stack?: string) => {
    if (sent >= 5 || !message) return
    sent += 1
    const body = JSON.stringify({
      kind,
      message: message.slice(0, 280),
      stack: stack ? stack.slice(0, 1000) : undefined,
      route: window.location.pathname.slice(0, 120),
      release: __APP_VERSION__,
    })
    void fetch('/api/telemetry/client-error', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-gs-requested-with': 'fetch' },
      body,
      keepalive: true,
    }).catch(() => undefined)
  }
  window.addEventListener('error', (e) => {
    const err = e.error as Error | undefined
    report('error', err?.message || e.message || 'Window error', err?.stack)
  })
  window.addEventListener('unhandledrejection', (e) => {
    const reason = e.reason as Error | string | undefined
    const msg = typeof reason === 'string' ? reason : reason?.message || 'Unhandled rejection'
    report('unhandledrejection', msg, typeof reason === 'object' ? reason?.stack : undefined)
  })
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
