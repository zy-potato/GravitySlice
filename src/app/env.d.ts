/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** 数据模式（DATA §13.3、§41）：缺省 / 'local' = 本机内存实现；'site' = 站点函数；'api' = 独立后端 /api */
  readonly VITE_DATA_MODE?: 'local' | 'site' | 'api'
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}

/** 由 vite.config.ts 的 define 注入：「设置 → 关于」显示的版本号与构建号 */
declare const __APP_VERSION__: string
declare const __APP_BUILD__: string
