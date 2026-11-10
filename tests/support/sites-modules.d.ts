// sites/functions/*.mjs 是无类型的纯 JS（Deno 部署用）；测试里按 any 使用，由契约测试保证行为。
declare module '*.mjs'
