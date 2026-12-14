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
  type AuditHost,
  type BriefHost,
  type EffectiveMode,
  type ReadonlyToolPort,
  type RunEvent,
  type RunStore,
} from 'aegis-reviewer'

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
  registered: ReadonlyArray<{ graph: string; graphVersion: string }>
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
