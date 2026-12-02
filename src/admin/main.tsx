import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@/styles/index.css'
import { AdminApp } from './AdminApp'

const rootEl = document.getElementById('admin-root')
if (!rootEl) {
  throw new Error('缺少 #admin-root 挂载节点')
}

createRoot(rootEl).render(
  <StrictMode>
    <AdminApp />
  </StrictMode>,
)
