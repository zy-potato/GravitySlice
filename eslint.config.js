import js from '@eslint/js'
import reactHooks from 'eslint-plugin-react-hooks'
import reactRefresh from 'eslint-plugin-react-refresh'
import globals from 'globals'
import tseslint from 'typescript-eslint'

export default tseslint.config(
  {
    ignores: [
      'dist/**',
      'server/dist/**',
      'reports/**',
      'node_modules/**',
      'playwright-report/**',
      'test-results/**',
      'coverage/**',
      'sites-validation/**',
      // 审查员的一次性浏览器探针脚本（只读截图/交互审计），非产品代码，不纳入 lint 门禁
      'reviews/tools/**',
      // Claude Code 团队配置（hooks、skills 自带脚本），非产品代码
      '.claude/**',
      // C++20 独立微服务目录（含 CMake FetchContent 拉取的 _deps 第三方源码）
      'server/realtime-gateway/**',
      'server/video-worker/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    // 运维脚本（Node 运行，如 scripts/llm-smoke.mjs 经 stdin 送进 api 容器执行）
    files: ['scripts/**/*.mjs'],
    languageOptions: { globals: { ...globals.node } },
  },
  {
    files: ['**/*.{ts,tsx}'],
    languageOptions: {
      globals: { ...globals.browser, ...globals.node },
    },
    plugins: {
      'react-hooks': reactHooks,
      'react-refresh': reactRefresh,
    },
    rules: {
      ...reactHooks.configs.recommended.rules,
      'react-refresh/only-export-components': ['warn', { allowConstantExport: true }],
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
    },
  },
  {
    // DATA.md §7.3/§7.4：seed/prune 是内存实现专属，界面只依赖 DataStore 接口
    files: ['src/app/**/*.{ts,tsx}', 'src/components/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector: "MemberExpression[property.name=/^(seed|prune)$/]",
          message: '界面不得调用 store.seed / store.prune（DATA.md §7.3、§7.4），演示数据只经 @/demo',
        },
      ],
      // DATA.md §11.1：界面只用异步 data，同步 store 只给 src/demo 与 tests
      'no-restricted-imports': [
        'error',
        {
          paths: [
            {
              name: '@/data',
              importNames: ['store', 'createMemoryStore'],
              message: '界面只能用 data（DATA.md §11.1），store 只给 src/demo 与 tests',
            },
          ],
          patterns: [
            { group: ['@/data/*'], message: '界面只从 @/data 导入（DATA.md §11.1）' },
            { regex: '^\\.{1,2}/(.*/)?data(/.*)?$', message: '界面只从 @/data 导入（DATA.md §11.1）' },
          ],
        },
      ],
    },
  },
)
