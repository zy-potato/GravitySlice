import { Route, BrowserRouter, Routes } from 'react-router-dom'
import { DesignPage } from '@/app/design/DesignPage'
import { HomeRoute } from '@/app/home/HomeRoute'

export function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/design" element={<DesignPage />} />
        <Route path="*" element={<HomeRoute />} />
      </Routes>
    </BrowserRouter>
  )
}
