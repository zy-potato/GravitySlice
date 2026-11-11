/// <reference types="vitest/config" />
import { fileURLToPath } from 'node:url'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  server: {
    port: 5173,
    // 站点模式本地联调与 E2E：GS_API_PROXY 指向本地假后端（DATA §13.5）；不改 Host/Origin
    proxy: process.env.GS_API_PROXY
      ? { '/api': { target: process.env.GS_API_PROXY }, '/functions/v1/app': { target: process.env.GS_API_PROXY } }
      : undefined,
  },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts', 'src/**/*.test.ts'],
  },
})
