/// <reference types="vitest/config" />
import { execSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

/** 「设置 → 关于」显示的版本号（DATA §39.3 ⑦）：产品版本 + 构建时的提交短号；拿不到 git 时写 dev */
const APP_VERSION = 'V1.1'
function buildId(): string {
  try {
    return execSync('git rev-parse --short HEAD', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim() || 'dev'
  } catch {
    return 'dev'
  }
}

export default defineConfig({
  plugins: [react(), tailwindcss()],
  define: {
    __APP_VERSION__: JSON.stringify(APP_VERSION),
    __APP_BUILD__: JSON.stringify(buildId()),
  },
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
  build: {
    rolldownOptions: {
      output: {
        // 首包口径（DATA §40.4）：local 模式的本机内存数据层与演示数据承担「后端」职责，单独成块 local-backend-*，
        // 守卫单测按它拆分统计（界面 + 框架 < 150KB gzip，全口径 < 210KB）
        codeSplitting: {
          groups: [{ name: 'local-backend', test: /[\\/]src[\\/](data|demo)[\\/]/ }],
        },
      },
    },
  },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts', 'src/**/*.test.ts'],
  },
})
