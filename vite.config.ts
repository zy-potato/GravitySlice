/// <reference types="vitest/config" />
import { execSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

/** 「设置 → 关于」显示的版本号（DATA §39.3 ⑦）：产品版本 + 构建时的提交短号；拿不到 git 时写 dev */
const APP_VERSION = '1.1.0'
function buildId(): string {
  try {
    return execSync('git rev-parse --short HEAD', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim() || 'dev'
  } catch {
    return 'dev'
  }
}

const SRC_DIR = fileURLToPath(new URL('./src/', import.meta.url))
/** local-backend 分块收的目录（绝对路径前缀） */
const LOCAL_BACKEND_DIRS = [`${SRC_DIR}data/`, `${SRC_DIR}demo/`]
/**
 * DataError 类（src/data/errors.ts，零运行时依赖）留在共享侧：src/lib/password.ts 也引用它，
 * 收进 local-backend 会形成「local-backend ↔ 共享 lib 分块」的循环静态依赖（类有暂时性死区，求值顺序一变就会报错）
 */
const SHARED_DATA_ERRORS = `${SRC_DIR}data/errors.ts`

const API_BUILD = process.env.VITE_DATA_MODE === 'api'
const API_PROXY_TARGET = process.env.GS_API_PROXY ?? (API_BUILD ? 'http://127.0.0.1:8787' : undefined)

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    {
      name: 'gs-admin-slash-redirect',
      configureServer(server) {
        server.middlewares.use((req, res, next) => {
          if (req.url === '/admin') {
            res.statusCode = 302
            res.setHeader('Location', '/admin/')
            res.end()
            return
          }
          next()
        })
      },
      configurePreviewServer(server) {
        server.middlewares.use((req, res, next) => {
          if (req.url === '/admin') {
            res.statusCode = 302
            res.setHeader('Location', '/admin/')
            res.end()
            return
          }
          next()
        })
      },
    },
  ],
  define: {
    __APP_VERSION__: JSON.stringify(APP_VERSION),
    __APP_BUILD__: JSON.stringify(buildId()),
  },
  resolve: {
    alias: [
      ...(API_BUILD
        ? [
            { find: /^@\/data$/, replacement: fileURLToPath(new URL('./src/data/index.api.ts', import.meta.url)) },
            { find: /^@\/demo$/, replacement: fileURLToPath(new URL('./src/demo/index.api.ts', import.meta.url)) },
            { find: /^@\/app\/plaza\/localPosts$/, replacement: fileURLToPath(new URL('./src/app/plaza/localPosts.api.ts', import.meta.url)) },
          ]
        : []),
      { find: '@', replacement: fileURLToPath(new URL('./src', import.meta.url)) },
      { find: /^aegis-reviewer\/testing$/, replacement: fileURLToPath(new URL('./server/node_modules/aegis-reviewer/src/testing.ts', import.meta.url)) },
      { find: /^aegis-reviewer$/, replacement: fileURLToPath(new URL('./server/node_modules/aegis-reviewer/src/index.ts', import.meta.url)) },
    ],
  },
  server: {
    port: 5173,
    // api 模式本地联调与 E2E：指向本地独立后端（DATA §41.4）；不改 Host/Origin
    proxy: API_PROXY_TARGET ? { '/api': { target: API_PROXY_TARGET } } : undefined,
  },
  build: {
    rolldownOptions: {
      input: {
        main: fileURLToPath(new URL('./index.html', import.meta.url)),
        admin: fileURLToPath(new URL('./admin/index.html', import.meta.url)),
      },
      output: API_BUILD
        ? undefined
        : {
            // 首包口径（DATA §40.4）：local 模式的本机内存数据层与演示数据承担「后端」职责，单独成块 local-backend-*，
            // 守卫单测按它拆分统计（界面 + 框架 < 150KB gzip，全口径 < 210KB）。
            // 只收项目根下的 src/data、src/demo（不误收 node_modules 里同名目录）；
            // includeDependenciesRecursively: false —— 不把它们依赖的 src/lib 等模块一起拉进来，界面也在用的工具留在界面侧（code-v1.1-7 M-1）
            codeSplitting: {
              groups: [
                {
                  name: 'local-backend',
                  test: (id) => id !== SHARED_DATA_ERRORS && LOCAL_BACKEND_DIRS.some((dir) => id.startsWith(dir)),
                  includeDependenciesRecursively: false,
                },
              ],
            },
          },
    },
  },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts', 'src/**/*.test.ts'],
    exclude: ['tests/api/**', 'node_modules/**'],
  },
})
