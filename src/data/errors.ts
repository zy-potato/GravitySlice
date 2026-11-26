/**
 * DataError 单独成文件（V1.1-6b）：src/lib/password.ts 需要抛 DataError，
 * 放在 store.ts 会形成 lib ↔ store 循环引用；store.ts 原样再导出，外部用法不变。
 */
import type { DataErrorField } from './constants'

export class DataError extends Error {
  readonly reason: string
  /** 错误类别（DATA §13.1），如 invalid_input、conflict、unauthorized、rate_limited、network、unavailable（地点搜索的上游不可用，§19.2） */
  readonly code?: string
  /** emitSignal 的拒绝带 EmitField；createPost 的敏感词拒绝带 PostField；createComment 的输入与频控拒绝带 'comment' */
  readonly field?: DataErrorField
  constructor(reason: string, code?: string, field?: DataErrorField) {
    super(reason)
    this.name = 'DataError'
    this.reason = reason
    if (code !== undefined) this.code = code
    if (field !== undefined) this.field = field
  }
}
