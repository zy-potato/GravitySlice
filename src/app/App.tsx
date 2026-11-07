import { Route, BrowserRouter, Routes } from 'react-router-dom'
import { DesignPage } from '@/app/design/DesignPage'

export function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/design" element={<DesignPage />} />
        <Route
          path="*"
          element={
            <main className="mx-auto flex min-h-dvh max-w-[480px] items-center justify-center px-4 text-center">
              <p className="text-sm text-text-secondary">
                M0 阶段：业务页面尚未开发。请前往 <a className="underline" href="/design">/design</a> 查看设计规范。
              </p>
            </main>
          }
        />
      </Routes>
    </BrowserRouter>
  )
}
