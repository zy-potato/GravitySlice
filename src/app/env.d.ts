/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** 数据模式（CLAUDE.md「两种数据模式」）：缺省 / 'local' = 本机内存实现；'site' = 站点函数 /api */
  readonly VITE_DATA_MODE?: 'local' | 'site'
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}
