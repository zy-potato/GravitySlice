/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** 数据模式（DATA §41、V1.3-2 退役 site 后）：缺省 / 'local' = 本机内存实现；'api' = 独立后端 /api */
  readonly VITE_DATA_MODE?: 'local' | 'api'
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}

/** 由 vite.config.ts 的 define 注入：「设置 → 关于」显示的版本号与构建号 */
declare const __APP_VERSION__: string
declare const __APP_BUILD__: string
