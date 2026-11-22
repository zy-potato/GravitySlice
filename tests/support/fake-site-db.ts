/**
 * 站点数据库的本地假实现（docs/DATA.md §12.2、§12.3）。
 *
 * 模仿 Qoder 站点注入的 supabase 风格链式客户端，只实现 §12.2 白名单：
 *   from(t) · select(cols, { count: 'exact' }?) · eq · gte · lte · lt ·
 *   order(col, { ascending }) · range(a, b) · limit(n) ·
 *   insert(row | rows) · update(patch) + 过滤 · delete() + 过滤
 * update/delete/insert 之后可接 .select() 取受影响行。
 * 注意：`.in()` 已移出白名单（2026-11-12 Qoder 实测平台不支持，500）：访问即按白名单规则抛错，多值读取改为逐个 eq。白名单以外的任何方法或属性访问立即抛错，
 * 这样 routes.mjs 一旦用到平台没验证过的操作，本地测试就会红。
 *
 * 行为约定（与 PostgREST 对齐，路由代码不应依赖更多）：
 * - 结果恒为 { data, error, count }；约束冲突、列不存在等走 error，不抛异常。
 * - 主键与 UNIQUE 约束都被执行（NULL 不参与唯一性，同 Postgres）；冲突 error = { code: '23505', status: 409 }。
 * - 多行 insert 原子：任何一行冲突则全部不写。
 * - 没有过滤条件的 update / delete 抛错（防止测试里误清空表）。
 * - timestamptz 列按 ISO 字符串存取与比较：写入与过滤值都规范化为 toISOString()。
 * - 未显式 limit/range 的 select 最多返回 maxRows 行（默认 1000，模拟平台行数上限）。
 * - 返回给调用方的行都是深拷贝，改它们不影响库内数据。
 *
 * 测试钩子：
 * - afterCall(n, cb)：从现在起第 n 次数据库调用「执行完成、结果交付给调用方之前」先 await cb()，
 *   用来在两个 await 之间插入另一个请求，测并发交错。一次性；回调里发起的数据库调用不计入当前 n。
 * - failWhen(match, error?, times?)：让匹配的调用返回 error，用于测 500 与回滚路径。
 * - dump(table) / callCount / calls：断言库里存了什么（隐私）、调用了几次什么。
 *
 * 红线：纯进程内对象，不触达任何网络。
 */

export type Row = Record<string, unknown>
export type ColumnType = 'text' | 'integer' | 'bigint' | 'uuid' | 'timestamptz' | 'boolean' | 'jsonb'

export interface TableSchema {
  columns: Record<string, ColumnType>
  primaryKey?: string[]
  /** 每项是一个 UNIQUE 约束的列组合 */
  unique?: string[][]
}

export interface DbError {
  code: string
  status: number
  message: string
}

export interface DbResult {
  data: Row[] | null
  error: DbError | null
  count: number | null
}

export type DbOp = 'select' | 'insert' | 'update' | 'delete'

export interface DbCall {
  index: number
  table: string
  op: DbOp
}

/** 站点函数收到的 BackendError 的测试替身（形状同 _qoder/backend.mjs：message=code，带 status） */
export class TestBackendError extends Error {
  readonly code: string
  readonly status: number
  constructor(code: string, status = 500) {
    super(code)
    this.name = 'BackendError'
    this.code = code
    this.status = status
  }
}

/** docs/DATA.md §12.3 的表。改 sites/migrations 时同步这里（契约测试里另有一致性检查可加） */
export const SITE_SCHEMA: Record<string, TableSchema> = {
  posts: {
    columns: {
      id: 'uuid', author_id: 'text', title: 'text', text: 'text', images: 'jsonb', slice: 'text', city_id: 'text', place_id: 'text',
      place_name: 'text', place_city: 'text', aspect: 'text', like_count: 'integer', auto_hidden: 'boolean', created_at: 'timestamptz',
      comment_count: 'integer', signal_count: 'integer',
    },
    primaryKey: ['id'],
  },
  post_comments: {
    columns: {
      id: 'uuid', post_id: 'uuid', author_id: 'text', parent_id: 'uuid', reply_to_id: 'uuid',
      text: 'text', auto_hidden: 'boolean', created_at: 'timestamptz',
    },
    primaryKey: ['id'],
  },
  post_conversions: {
    columns: { signal_id: 'uuid', post_id: 'uuid', visitor_id: 'text', created_at: 'timestamptz' },
    primaryKey: ['signal_id'],
  },
  post_images: {
    columns: {
      id: 'uuid', uploader_id: 'text', content_type: 'text', width: 'integer', height: 'integer', bytes: 'integer', chunk_bytes: 'integer',
      chunk_count: 'integer', status: 'text', post_id: 'uuid', created_at: 'timestamptz', claimed_at: 'timestamptz',
    },
    primaryKey: ['id'],
  },
  post_image_chunks: { columns: { image_id: 'uuid', seq: 'integer', data: 'text' }, unique: [['image_id', 'seq']] },
  post_marks: {
    columns: { post_id: 'uuid', visitor_id: 'text', kind: 'text', created_at: 'timestamptz' },
    unique: [['post_id', 'visitor_id', 'kind']],
  },
  visitors: {
    columns: {
      id: 'text',
      key_hash: 'text',
      name: 'text',
      avatar_seed: 'text',
      age_confirmed_at: 'timestamptz',
      created_at: 'timestamptz',
    },
    primaryKey: ['id'],
  },
  signals: {
    columns: {
      id: 'uuid',
      visitor_id: 'text',
      slice: 'text',
      note: 'text',
      place_label: 'text',
      need: 'integer',
      ttl_minutes: 'integer',
      lat_grid: 'integer',
      lng_grid: 'integer',
      status: 'text',
      created_at: 'timestamptz',
      expires_at: 'timestamptz',
      ended_at: 'timestamptz',
      response_count: 'integer',
      accepted_count: 'integer',
      source_post_id: 'uuid',
    },
    primaryKey: ['id'],
  },
  signal_slots: {
    columns: {
      visitor_id: 'text',
      slice: 'text',
      slot_no: 'integer',
      signal_id: 'uuid',
      expires_at: 'timestamptz',
    },
    unique: [
      ['visitor_id', 'slice'],
      ['visitor_id', 'slot_no'],
    ],
  },
  responses: {
    columns: {
      id: 'uuid',
      signal_id: 'uuid',
      visitor_id: 'text',
      status: 'text',
      created_at: 'timestamptz',
      updated_at: 'timestamptz',
      raise_id: 'uuid',
    },
    primaryKey: ['id'],
    unique: [['signal_id', 'visitor_id']],
  },
  accept_slots: {
    columns: { signal_id: 'uuid', slot_no: 'integer', response_id: 'uuid', raise_id: 'uuid' },
    unique: [['signal_id', 'slot_no'], ['response_id']],
  },
  rooms: {
    columns: {
      id: 'uuid',
      signal_id: 'uuid',
      response_id: 'uuid',
      initiator_id: 'text',
      responder_id: 'text',
      slice: 'text',
      place_label: 'text',
      created_at: 'timestamptz',
      last_sender_id: 'text',
      last_text: 'text',
      last_at: 'timestamptz',
      initiator_spoke: 'boolean',
      responder_spoke: 'boolean',
    },
    primaryKey: ['id'],
    unique: [['response_id']],
  },
  blocks: {
    columns: { blocker_id: 'text', blocked_id: 'text', created_at: 'timestamptz' },
    unique: [['blocker_id', 'blocked_id']],
  },
  reports: {
    columns: {
      id: 'uuid',
      reporter_id: 'text',
      target_type: 'text',
      target_id: 'text',
      reason: 'text',
      created_at: 'timestamptz',
    },
    primaryKey: ['id'],
    unique: [['reporter_id', 'target_type', 'target_id']],
  },
  buddy_wishes: {
    columns: { wisher_id: 'text', target_id: 'text', room_id: 'uuid', created_at: 'timestamptz' },
    unique: [['wisher_id', 'target_id']],
  },
  buddies: {
    columns: { a_id: 'text', b_id: 'text', room_id: 'uuid', created_at: 'timestamptz' },
    unique: [['a_id', 'b_id']],
  },
  room_messages: {
    columns: { id: 'uuid', room_id: 'uuid', sender_id: 'text', text: 'text', created_at: 'timestamptz' },
    primaryKey: ['id'],
  },
  rate_events: {
    columns: { id: 'uuid', bucket: 'text', key: 'text', cell: 'text', at: 'timestamptz' },
    primaryKey: ['id'],
  },
  settings: {
    columns: { key: 'text', value: 'text' },
    primaryKey: ['key'],
  },
}

export interface CallMatch {
  table?: string
  op?: DbOp
}

export interface FakeSiteDbOptions {
  schema?: Record<string, TableSchema>
  /** 未显式 limit/range 时 select 的行数上限，默认 1000 */
  maxRows?: number
}

export interface FakeSiteDb {
  /** 交给 application({ db }) 的客户端 */
  client: unknown
  readonly callCount: number
  readonly calls: readonly DbCall[]
  afterCall(n: number, cb: () => void | Promise<void>): void
  failWhen(match: CallMatch, error?: Partial<DbError>, times?: number): void
  /** 库内当前全部行的拷贝（断言隐私、清理结果用） */
  dump(table: string): Row[]
  /** 直接清空某表（不计入调用） */
  reset(): void
}

export const MAX_QUERY_ROWS = 1000

type Filter = { kind: 'eq' | 'in' | 'gte' | 'lte' | 'lt'; col: string; value: unknown }

interface QueryState {
  table: string
  op: DbOp | null
  cols: string
  countExact: boolean
  returning: boolean
  insertRows: Row[]
  patch: Row
  filters: Filter[]
  orders: Array<{ col: string; ascending: boolean }>
  offset: number
  limit: number | null
  hasRange: boolean
  rowLimitError: DbError | null
}

const ALLOWED_CLIENT = new Set(['from'])
const ALLOWED_QUERY = new Set([
  'select', 'eq', 'gte', 'lte', 'lt', 'order', 'range', 'limit', 'insert', 'update', 'delete', 'then',
])

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function dbError(code: string, status: number, message: string): DbError {
  return { code, status, message }
}

class DbFailure extends Error {
  readonly dbError: DbError
  constructor(e: DbError) {
    super(e.message)
    this.dbError = e
  }
}

function clone<T>(v: T): T {
  return structuredClone(v)
}

export function createFakeSiteDb(options: FakeSiteDbOptions = {}): FakeSiteDb {
  const schema = options.schema ?? SITE_SCHEMA
  const maxRows = options.maxRows ?? 1000
  const tables = new Map<string, Row[]>(Object.keys(schema).map((t) => [t, []]))
  const calls: DbCall[] = []
  const hooks: Array<{ at: number; cb: () => void | Promise<void> }> = []
  const failures: Array<{ match: CallMatch; error: DbError; times: number }> = []

  function tableName(raw: string): string {
    const name = raw.startsWith('app.') ? raw.slice(4) : raw
    if (!schema[name]) throw new DbFailure(dbError('42P01', 404, `relation "${raw}" does not exist`))
    return name
  }

  function colType(table: string, col: string): ColumnType {
    const t = schema[table]?.columns[col]
    if (!t) throw new DbFailure(dbError('42703', 400, `column ${table}.${col} does not exist`))
    return t
  }

  /** 校验并规范化写入值（NULL 放行，非空约束只对主键列检查） */
  function coerce(table: string, col: string, value: unknown): unknown {
    const type = colType(table, col)
    if (value === null || value === undefined) return null
    const bad = () =>
      new DbFailure(dbError('22P02', 400, `invalid input for ${table}.${col} (${type}): ${JSON.stringify(value)}`))
    switch (type) {
      case 'text':
        if (typeof value !== 'string') throw bad()
        return value
      case 'integer':
      case 'bigint':
        if (typeof value !== 'number' || !Number.isInteger(value)) throw bad()
        if (type === 'integer' && Math.abs(value) > 2147483647) throw bad()
        return value
      case 'uuid':
        if (typeof value !== 'string' || !UUID_RE.test(value)) throw bad()
        return value.toLowerCase()
      case 'timestamptz': {
        if (typeof value !== 'string') throw bad()
        const ms = Date.parse(value)
        if (Number.isNaN(ms)) throw bad()
        return new Date(ms).toISOString()
      }
      case 'boolean':
        if (typeof value !== 'boolean') throw bad()
        return value
      case 'jsonb':
        return clone(value)
    }
  }

  function cmp(a: unknown, b: unknown): number {
    if (typeof a === 'number' && typeof b === 'number') return a - b
    const sa = String(a)
    const sb = String(b)
    return sa < sb ? -1 : sa > sb ? 1 : 0
  }

  function matches(row: Row, f: Filter): boolean {
    const v = row[f.col]
    if (v === null || v === undefined) return false // SQL：与 NULL 比较恒不成立
    switch (f.kind) {
      case 'eq':
        return cmp(v, f.value) === 0
      case 'in':
        return (f.value as unknown[]).some((x) => cmp(v, x) === 0)
      case 'gte':
        return cmp(v, f.value) >= 0
      case 'lte':
        return cmp(v, f.value) <= 0
      case 'lt':
        return cmp(v, f.value) < 0
    }
  }

  function uniqueSets(table: string): string[][] {
    const s = schema[table]
    return [...(s?.primaryKey ? [s.primaryKey] : []), ...(s?.unique ?? [])]
  }

  /** 检查 rows 作为整表时是否违反主键 / UNIQUE */
  function checkConstraints(table: string, rows: Row[]): void {
    const pk = schema[table]?.primaryKey
    if (pk) {
      for (const r of rows) {
        for (const c of pk) {
          if (r[c] === null || r[c] === undefined) {
            throw new DbFailure(dbError('23502', 400, `null value in column "${c}" violates not-null constraint`))
          }
        }
      }
    }
    for (const cols of uniqueSets(table)) {
      const seen = new Set<string>()
      for (const r of rows) {
        if (cols.some((c) => r[c] === null || r[c] === undefined)) continue
        const key = JSON.stringify(cols.map((c) => r[c]))
        if (seen.has(key)) {
          throw new DbFailure(
            dbError('23505', 409, `duplicate key value violates unique constraint on (${cols.join(', ')})`),
          )
        }
        seen.add(key)
      }
    }
  }

  function project(rows: Row[], table: string, cols: string): Row[] {
    const trimmed = cols.trim()
    if (trimmed === '*' || trimmed === '') return rows.map(clone)
    const names = trimmed.split(',').map((c) => c.trim())
    for (const n of names) colType(table, n)
    return rows.map((r) => Object.fromEntries(names.map((n) => [n, clone(r[n] ?? null)])))
  }

  function matched(table: string, state: QueryState): Row[] {
    const all = tables.get(table) ?? []
    return all.filter((r) => state.filters.every((f) => matches(r, f)))
  }

  function execute(state: QueryState): DbResult {
    if (!state.op) throw new Error('假数据库：查询没有指定操作（需要 select/insert/update/delete 之一）')
    const table = tableName(state.table)
    const stored = tables.get(table) ?? []
    const filters: Filter[] = state.filters.map((f) => ({
      ...f,
      value: f.kind === 'in'
        ? (f.value as unknown[]).map((v) => coerce(table, f.col, v))
        : coerce(table, f.col, f.value),
    }))
    state = { ...state, filters }

    if (state.op === 'select') {
      if (state.rowLimitError) throw new DbFailure(state.rowLimitError)
      let rows = matched(table, state)
      const count = rows.length
      for (const o of [...state.orders].reverse()) {
        colType(table, o.col)
        const dir = o.ascending ? 1 : -1
        rows = [...rows].sort((a, b) => {
          const av = a[o.col]
          const bv = b[o.col]
          const an = av === null || av === undefined
          const bn = bv === null || bv === undefined
          if (an || bn) return an === bn ? 0 : (an ? 1 : -1) * dir // NULL：升序在后，降序在前
          return cmp(av, bv) * dir
        })
      }
      const limit = state.limit ?? (state.hasRange ? Infinity : maxRows)
      rows = rows.slice(state.offset, state.offset + limit)
      return { data: project(rows, table, state.cols), error: null, count: state.countExact ? count : null }
    }

    if (state.op === 'insert') {
      const incoming = state.insertRows.map((raw) => {
        const row: Row = Object.fromEntries(Object.keys(schema[table]?.columns ?? {}).map((c) => [c, null]))
        for (const [c, v] of Object.entries(raw)) row[c] = coerce(table, c, v)
        return row
      })
      checkConstraints(table, [...stored, ...incoming])
      stored.push(...incoming)
      return { data: state.returning ? project(incoming, table, state.cols) : null, error: null, count: null }
    }

    if (state.filters.length === 0) {
      throw new Error(`假数据库：${state.op} 必须带过滤条件（${state.table}）`)
    }
    const hit = matched(table, state)

    if (state.op === 'update') {
      const patch: Row = {}
      for (const [c, v] of Object.entries(state.patch)) patch[c] = coerce(table, c, v)
      const updated = hit.map((r) => ({ ...r, ...patch }))
      const next = stored.map((r) => {
        const i = hit.indexOf(r)
        return i >= 0 ? (updated[i] as Row) : r
      })
      checkConstraints(table, next)
      hit.forEach((r, i) => Object.assign(r, updated[i]))
      return { data: state.returning ? project(hit, table, state.cols) : null, error: null, count: null }
    }

    // delete
    const keep = stored.filter((r) => !hit.includes(r))
    stored.length = 0
    stored.push(...keep)
    return { data: state.returning ? project(hit, table, state.cols) : null, error: null, count: null }
  }

  let callCount = 0

  function consumeFailure(call: DbCall): DbError | null {
    for (const f of failures) {
      if (f.times <= 0) continue
      if (f.match.table && tableNameSafe(f.match.table) !== call.table) continue
      if (f.match.op && f.match.op !== call.op) continue
      f.times -= 1
      return f.error
    }
    return null
  }

  function tableNameSafe(raw: string): string {
    return raw.startsWith('app.') ? raw.slice(4) : raw
  }

  async function run(state: QueryState): Promise<DbResult> {
    const index = ++callCount
    let result: DbResult
    try {
      if (!state.op) throw new Error('假数据库：查询没有指定操作（需要 select/insert/update/delete 之一）')
      const call: DbCall = { index, table: tableNameSafe(state.table), op: state.op }
      calls.push(call)
      const injected = consumeFailure(call)
      result = injected
        ? { data: null, error: injected, count: null }
        : execute(state)
    } catch (e) {
      if (e instanceof DbFailure) result = { data: null, error: e.dbError, count: null }
      else throw e
    }
    // 让出一次微任务，使并发请求能在两次 await 之间交错；然后跑到点的钩子
    await Promise.resolve()
    const due = hooks.filter((h) => h.at === index)
    for (const h of due) {
      hooks.splice(hooks.indexOf(h), 1)
      await h.cb()
    }
    return result
  }

  function newState(table: string): QueryState {
    return {
      table, op: null, cols: '*', countExact: false, returning: false,
      insertRows: [], patch: {}, filters: [], orders: [], offset: 0, limit: null, hasRange: false,
      rowLimitError: null,
    }
  }

  class Query {
    private promise: Promise<DbResult> | null = null
    /** 对外的守卫代理；链式方法返回它，保证每一步都过白名单检查 */
    self: Query = this
    constructor(private readonly state: QueryState) {}

    private requireRead(what: string): void {
      if (this.state.op !== 'select') throw new Error(`假数据库：${what} 只能用在 select 查询上`)
    }

    select(cols = '*', opts?: { count?: string }): Query {
      const s = this.state
      if (opts?.count !== undefined && opts.count !== 'exact') {
        throw new Error(`假数据库：select 的 count 只支持 'exact'，收到 ${String(opts.count)}`)
      }
      if (s.op === null) {
        s.op = 'select'
        s.countExact = opts?.count === 'exact'
      } else if (s.op !== 'select' && !s.returning) {
        s.returning = true
      } else {
        throw new Error('假数据库：select 重复调用')
      }
      s.cols = cols
      return this.self
    }

    private filter(kind: Filter['kind'], col: string, value: unknown): Query {
      const s = this.state
      if (s.op === null || s.op === 'insert') throw new Error(`假数据库：${kind} 不能用在 ${s.op ?? '未指定操作'} 上`)
      if (kind === 'in' && !Array.isArray(value)) throw new Error('假数据库：in() 需要数组')
      // 值的类型校验与规范化推迟到执行时（出错走 error 结果而不是同步抛）
      for (const v of kind === 'in' ? (value as unknown[]) : [value]) {
        if (v === null || v === undefined) {
          throw new Error(`假数据库：过滤值不能为 null/undefined（${s.table}.${col}），白名单里没有 is()`)
        }
      }
      s.filters.push({ kind, col, value })
      return this.self
    }
    eq(col: string, value: unknown): Query { return this.filter('eq', col, value) }
    gte(col: string, value: unknown): Query { return this.filter('gte', col, value) }
    lte(col: string, value: unknown): Query { return this.filter('lte', col, value) }
    lt(col: string, value: unknown): Query { return this.filter('lt', col, value) }

    order(col: string, opts?: { ascending?: boolean }): Query {
      this.requireRead('order')
      this.state.orders.push({ col, ascending: opts?.ascending ?? true })
      return this.self
    }
    range(from: number, to: number): Query {
      this.requireRead('range')
      if (!Number.isInteger(from) || !Number.isInteger(to) || from < 0 || to < from) {
        throw new Error(`假数据库：range(${from}, ${to}) 参数非法`)
      }
      const span = to - from + 1
      if (span > MAX_QUERY_ROWS) {
        this.state.rowLimitError = dbError('PGRST_LIMIT', 500, 'limit/range exceeds 1000 rows')
      }
      this.state.offset = from
      this.state.limit = span
      this.state.hasRange = true
      return this.self
    }
    limit(n: number): Query {
      this.requireRead('limit')
      if (!Number.isInteger(n) || n < 0) throw new Error(`假数据库：limit(${n}) 参数非法`)
      if (n > MAX_QUERY_ROWS) {
        this.state.rowLimitError = dbError('PGRST_LIMIT', 500, 'limit/range exceeds 1000 rows')
      }
      this.state.limit = this.state.limit === null ? n : Math.min(this.state.limit, n)
      return this.self
    }

    insert(rows: Row | Row[]): Query {
      if (this.state.op !== null) throw new Error('假数据库：insert 必须是链上的第一个操作')
      this.state.op = 'insert'
      this.state.insertRows = Array.isArray(rows) ? rows : [rows]
      return this.self
    }
    update(patch: Row): Query {
      if (this.state.op !== null) throw new Error('假数据库：update 必须是链上的第一个操作')
      this.state.op = 'update'
      this.state.patch = patch
      return this.self
    }
    delete(): Query {
      if (this.state.op !== null) throw new Error('假数据库：delete 必须是链上的第一个操作')
      this.state.op = 'delete'
      return this.self
    }

    then<T1 = DbResult, T2 = never>(
      onFulfilled?: ((value: DbResult) => T1 | PromiseLike<T1>) | null,
      onRejected?: ((reason: unknown) => T2 | PromiseLike<T2>) | null,
    ): Promise<T1 | T2> {
      this.promise ??= run(this.state)
      return this.promise.then(onFulfilled, onRejected)
    }
  }

  function guard<T extends object>(target: T, allowed: Set<string>, label: string): T {
    return new Proxy(target, {
      get(t, prop, receiver) {
        if (typeof prop === 'symbol') return Reflect.get(t, prop, receiver)
        if (!allowed.has(prop)) {
          throw new Error(`假数据库：${label}.${prop} 不在 DATA.md §12.2 白名单内`)
        }
        const v = Reflect.get(t, prop, receiver)
        // 方法绑定回原对象，链式返回的是原对象（不是代理），所以再包一层
        return typeof v === 'function' ? v.bind(t) : v
      },
    })
  }

  function wrapQuery(q: Query): Query {
    const proxy = guard(q, ALLOWED_QUERY, 'query')
    q.self = proxy
    return proxy
  }

  const client = guard(
    {
      from(table: string) {
        return wrapQuery(new Query(newState(table)))
      },
    },
    ALLOWED_CLIENT,
    'db',
  )

  return {
    client,
    get callCount() { return callCount },
    get calls() { return calls },
    afterCall(n, cb) {
      if (!Number.isInteger(n) || n < 1) throw new Error('afterCall 的 n 必须是 ≥1 的整数')
      hooks.push({ at: callCount + n, cb })
    },
    failWhen(match, error, times = 1) {
      failures.push({
        match,
        error: dbError(error?.code ?? 'XX000', error?.status ?? 500, error?.message ?? 'injected failure'),
        times,
      })
    },
    dump(table) {
      return (tables.get(tableNameSafe(table)) ?? []).map(clone)
    },
    reset() {
      for (const rows of tables.values()) rows.length = 0
    },
  }
}
