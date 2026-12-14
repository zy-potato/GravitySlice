/**
 * V-AgentReviewer Stage 2 宿主装配入口（只从公开入口 `aegis-reviewer` 导入，绝不触碰核心内部模块）。
 *
 * 职责：
 * 1. 按 `aegis-reviewer/docs/HOST-INTEGRATION.md §5` 固定顺序初始化运行时：
 *    readAgentConfig → effectiveMode（缺 Key 降级 shadow 并告警）→ 构造 L1/L2 客户端与进程级 ToolRateLimiter
 *    → 注册 audit-1 / brief-1 / ask-1 三张图 → assertResumable() 发版守卫；
 * 2. 提供 `verifyAgentBootstrap()` 供生产构建产物（`node server/dist/index.mjs --check-agent-bootstrap`）
 *    在无网络、无外部依赖下完成三图注册与 `assertResumable()` 启动验收。
 */
import {
  ASK_GRAPH,
  ASK_GRAPH_VERSION,
  AUDIT_GRAPH,
  AUDIT_GRAPH_VERSION,
  BRIEF_GRAPH,
  BRIEF_GRAPH_VERSION,
  DecisionClient,
  GraphRuntime,
  LEXICON_VERSION,
  POLICY_VERSION,
  RECORDING_FORMAT,
  ReviewClient,
  THRESHOLDS_VERSION,
  ToolRateLimiter,
  askGraph,
  auditGraph,
  briefGraph,
  deepseekFromEnv,
  effectiveMode,
  readAgentConfig,
  systemOneFromEnv,
  type AgentConfig,
  type AskHost,
  type AskState,
  type AuditHost,
  type AuditState,
  type BriefHost,
  type BriefState,
  type EffectiveMode,
  type GraphDef,
  type ReadonlyToolPort,
  type RunEvent,
  type RunStore,
} from 'aegis-reviewer'

import type { ServerConfig } from '../config'

export const AGENT_CORE_VERSIONS = {
  policy: POLICY_VERSION,
  thresholds: THRESHOLDS_VERSION,
  lexicon: LEXICON_VERSION,
  recordingFormat: RECORDING_FORMAT,
  graphs: {
    audit: AUDIT_GRAPH_VERSION,
    brief: BRIEF_GRAPH_VERSION,
    ask: ASK_GRAPH_VERSION,
  },
} as const

export interface AgentHosts<Tx> {
  audit: Omit<AuditHost<Tx>, 'mode'>
  brief: BriefHost<Tx>
  ask: AskHost<Tx>
}

export interface CreateAgentRuntimeOptions<Tx> {
  store: RunStore<Tx>
  hosts: AgentHosts<Tx>
  env?: NodeJS.ProcessEnv
  l1?: DecisionClient
  l2?: ReviewClient
  limiter?: ToolRateLimiter
  leaseMs?: number
  onEvent?: (event: RunEvent) => void
  onAlert?: (message: string) => void
}

export interface AgentRuntimeBundle<Tx> {
  config: AgentConfig
  mode: EffectiveMode
  l1: DecisionClient
  l2: ReviewClient
  limiter: ToolRateLimiter
  runtime: GraphRuntime<Tx>
  defs: {
    audit: GraphDef<AuditState, Tx>
    brief: GraphDef<BriefState, Tx>
    ask: GraphDef<AskState, Tx>
  }
  registered: ReadonlyArray<{ graph: string; graphVersion: string }>
}

/**
 * 将已解析的 `ServerConfig` 映射为核心 `readAgentConfig` / `effectiveMode` / provider 读取的 env 视图，
 * 使测试与多实例配置覆盖（`configOverrides`）完全隔离而不污染全局 `process.env`。
 */
export function agentEnvFromConfig(config: ServerConfig): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {
    GS_AGENT_AUDIT_MODE: config.agentAuditMode,
    GS_AGENT_AUTO_HIDE: config.agentAutoHide ? 'on' : 'off',
    GS_AGENT_SAMPLE_RATE: String(config.agentSampleRate),
    GS_AGENT_JEV_CONCURRENCY: String(config.agentJevConcurrency),
    GS_AGENT_L2_TIMEOUT_MS: String(config.agentL2TimeoutMs),
    GS_AGENT_HEARTBEAT_STALE_S: String(config.agentHeartbeatStaleS),
    GS_AGENT_MAX_LAG_S: String(config.agentMaxLagS),
  }
  if (config.decisionApiKey) env.GS_DECISION_KEY = config.decisionApiKey
  if (config.decisionBaseUrl) env.GS_DECISION_BASE_URL = config.decisionBaseUrl
  if (config.decisionModel) env.GS_DECISION_MODEL = config.decisionModel
  if (config.llmApiKey) env.GS_LLM_API_KEY = config.llmApiKey
  if (config.llmBaseUrl) env.GS_LLM_BASE_URL = config.llmBaseUrl
  if (config.llmModel) env.GS_LLM_MODEL = config.llmModel
  return env
}

/** 无网络 I/O 解析当前配置的 L1 / L2 模型名（供独立投递端与 worker 保持一致初始 State） */
export function resolveAgentModelNames(env: NodeJS.ProcessEnv = process.env): { jev: string; l2: string } {
  return {
    jev: systemOneFromEnv(env).model,
    l2: deepseekFromEnv(env).model,
  }
}

export async function createAgentRuntime<Tx>(
  options: CreateAgentRuntimeOptions<Tx>,
): Promise<AgentRuntimeBundle<Tx>> {
  const env = options.env ?? process.env
  const config = readAgentConfig(env)
  const mode = effectiveMode(config, env)
  if (mode.downgraded) {
    options.onAlert?.(`Agent 启动降级为 shadow：${mode.downgraded}`)
  }

  const l1 = options.l1 ?? new DecisionClient(systemOneFromEnv(env), { concurrency: config.jevConcurrency })
  const l2 = options.l2 ?? new ReviewClient(deepseekFromEnv(env))
  // 进程级单工具限频器，由 brief 与 ask 共用（HOST-INTEGRATION §3.5）
  const limiter = options.limiter ?? new ToolRateLimiter()

  const auditDef = auditGraph<Tx>({
    host: {
      ...options.hosts.audit,
      mode: () => ({ mode: mode.mode, hideAllowed: mode.hideAllowed }),
    },
    l1,
    l2,
    sampleRate: config.sampleRate,
  })
  const briefDef = briefGraph<Tx>({
    host: options.hosts.brief,
    llm: l2,
    limiter,
  })
  const askDef = askGraph<Tx>({
    host: options.hosts.ask,
    llm: l2,
    limiter,
  })

  const runtime = new GraphRuntime<Tx>(options.store, {
    ...(options.leaseMs !== undefined ? { leaseMs: options.leaseMs } : {}),
    ...(options.onEvent ? { onEvent: options.onEvent } : {}),
  })
    .register(auditDef)
    .register(briefDef)
    .register(askDef)

  // 发版守卫：库里存在未注册图版本的 waiting_human 运行时拒绝启动
  await runtime.assertResumable()

  return {
    config,
    mode,
    l1,
    l2,
    limiter,
    runtime,
    defs: {
      audit: auditDef,
      brief: briefDef,
      ask: askDef,
    },
    registered: runtime.registered(),
  }
}

function unimplemented(name: string): never {
  throw new Error(`Agent bootstrap probe does not execute ${name}`)
}

function createBootstrapProbeStore(): RunStore<never> {
  return {
    create: async () => unimplemented('RunStore.create'),
    claim: async () => unimplemented('RunStore.claim'),
    renew: async () => unimplemented('RunStore.renew'),
    commit: async () => unimplemented('RunStore.commit'),
    release: async () => unimplemented('RunStore.release'),
    relinquish: async () => unimplemented('RunStore.relinquish'),
    resume: async () => unimplemented('RunStore.resume'),
    listReclaimable: async () => [],
    waitingVersions: async () => [],
  }
}

function createBootstrapProbeTools(): ReadonlyToolPort {
  return {
    get_overview: async () => unimplemented('tool.get_overview'),
    get_funnel: async () => unimplemented('tool.get_funnel'),
    get_trending: async () => unimplemented('tool.get_trending'),
    get_ops_health: async () => unimplemented('tool.get_ops_health'),
    get_queue_stats: async () => unimplemented('tool.get_queue_stats'),
    sample_public_content: async () => unimplemented('tool.sample_public_content'),
    get_report_target: async () => unimplemented('tool.get_report_target'),
    get_author_compliance: async () => unimplemented('tool.get_author_compliance'),
  }
}

/**
 * 创建仅用于控制面（`runtime.start` / `runtime.resume` / `runtime.registered`）的轻量运行时束：
 * 当 API 进程设置 `GS_AGENT_WORKER_ENABLED=false`（独立部署 `agent-worker.mjs`）时，
 * 管理后台接口仍需调用 `runtime.start()` 发起 `brief`/`ask` 与 `runtime.resume()` 执行人工裁决 CAS，
 * 但绝不在控制面执行 `drive()`，因此无需 `gs_agent_ro` 只读池或外部模型 Key。
 */
export function createAgentControlPlaneRuntime<Tx>(
  store: RunStore<Tx>,
  env: NodeJS.ProcessEnv = {},
): Pick<AgentRuntimeBundle<Tx>, 'runtime' | 'defs' | 'registered'> & { models: { jev: string; l2: string } } {
  const probeTools = createBootstrapProbeTools()
  const config = readAgentConfig(env)
  const mode = effectiveMode(config, env)
  const l1 = new DecisionClient(systemOneFromEnv(env), { concurrency: config.jevConcurrency })
  const l2 = new ReviewClient(deepseekFromEnv(env))
  const limiter = new ToolRateLimiter()

  const auditDef = auditGraph<Tx>({
    host: {
      loadTarget: async () => unimplemented('audit.loadTarget'),
      targetStatus: async () => unimplemented('audit.targetStatus'),
      authorSignals: async () => unimplemented('audit.authorSignals'),
      mode: () => ({ mode: mode.mode, hideAllowed: mode.hideAllowed }),
      breakerAndHide: async () => unimplemented('audit.breakerAndHide'),
      createProposal: async () => unimplemented('audit.createProposal'),
      execute: async () => unimplemented('audit.execute'),
    },
    l1,
    l2,
    sampleRate: config.sampleRate,
  })
  const briefDef = briefGraph<Tx>({
    host: {
      tools: probeTools,
      createProposals: async () => unimplemented('brief.createProposals'),
      execute: async () => unimplemented('brief.execute'),
    },
    llm: l2,
    limiter,
  })
  const askDef = askGraph<Tx>({
    host: {
      tools: probeTools,
      createProposals: async () => unimplemented('ask.createProposals'),
      execute: async () => unimplemented('ask.execute'),
    },
    llm: l2,
    limiter,
  })

  const runtime = new GraphRuntime<Tx>(store).register(auditDef).register(briefDef).register(askDef)
  return {
    runtime,
    defs: { audit: auditDef, brief: briefDef, ask: askDef },
    registered: runtime.registered(),
    models: { jev: l1.model, l2: l2.model },
  }
}

/**
 * 生产产物启动自检：验证打包后的 `aegis-reviewer` 可在纯 Node 环境下完成配置解析、
 * 三张图（audit-1 / brief-1 / ask-1）注册与 `assertResumable()`，全程不连网、不读库、不打印密钥。
 */
export async function verifyAgentBootstrap(env: NodeJS.ProcessEnv = {}): Promise<{
  registered: ReadonlyArray<{ graph: string; graphVersion: string }>
  versions: typeof AGENT_CORE_VERSIONS
}> {
  const probeTools = createBootstrapProbeTools()
  const bundle = await createAgentRuntime<never>({
    store: createBootstrapProbeStore(),
    env,
    hosts: {
      audit: {
        loadTarget: async () => unimplemented('audit.loadTarget'),
        targetStatus: async () => unimplemented('audit.targetStatus'),
        authorSignals: async () => unimplemented('audit.authorSignals'),
        breakerAndHide: async () => unimplemented('audit.breakerAndHide'),
        createProposal: async () => unimplemented('audit.createProposal'),
        execute: async () => unimplemented('audit.execute'),
      },
      brief: {
        tools: probeTools,
        createProposals: async () => unimplemented('brief.createProposals'),
        execute: async () => unimplemented('brief.execute'),
      },
      ask: {
        tools: probeTools,
        createProposals: async () => unimplemented('ask.createProposals'),
        execute: async () => unimplemented('ask.execute'),
      },
    },
  })

  const expected = new Set([
    `${AUDIT_GRAPH}@${AUDIT_GRAPH_VERSION}`,
    `${BRIEF_GRAPH}@${BRIEF_GRAPH_VERSION}`,
    `${ASK_GRAPH}@${ASK_GRAPH_VERSION}`,
  ])
  for (const item of bundle.registered) {
    expected.delete(`${item.graph}@${item.graphVersion}`)
  }
  if (expected.size > 0) {
    throw new Error(`Missing registered graphs: ${[...expected].join(', ')}`)
  }

  return {
    registered: bundle.registered,
    versions: AGENT_CORE_VERSIONS,
  }
}
