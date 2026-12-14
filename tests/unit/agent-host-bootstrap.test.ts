import { describe, expect, it } from 'vitest'
import { MemoryRunStore, type MemoryTx } from 'aegis-reviewer/testing'
import {
  ASK_GRAPH_VERSION,
  AUDIT_GRAPH_VERSION,
  BRIEF_GRAPH_VERSION,
  POLICY_VERSION,
  RECORDING_FORMAT,
  type ReadonlyToolPort,
} from 'aegis-reviewer'

import { AGENT_CORE_VERSIONS, createAgentRuntime, verifyAgentBootstrap, type AgentHosts } from '../../server/src/agent/bootstrap'

function stubTools(): ReadonlyToolPort {
  return {
    get_overview: async () => ({}),
    get_funnel: async () => ({}),
    get_trending: async () => ({}),
    get_ops_health: async () => ({}),
    get_queue_stats: async () => ({}),
    sample_public_content: async () => ({}),
    get_report_target: async () => ({}),
    get_author_compliance: async () => ({}),
  }
}

function stubHosts(): AgentHosts<MemoryTx> {
  const tools = stubTools()
  return {
    audit: {
      loadTarget: async () => ({ status: 'deleted' }),
      targetStatus: async () => 'deleted',
      authorSignals: async () => null,
      breakerAndHide: async () => ({ breaker: 'pass', hidden: false }),
      createProposal: async () => ({ proposalId: 'p1' }),
      execute: async () => undefined,
    },
    brief: {
      tools,
      createProposals: async () => ({ proposalIds: [] }),
      execute: async () => undefined,
    },
    ask: {
      tools,
      createProposals: async () => ({ proposalIds: [] }),
      execute: async () => undefined,
    },
  }
}

describe('V-AgentReviewer Stage 2 Step 1: host bootstrap & core integration', () => {
  it('registers audit-1 / brief-1 / ask-1 and passes assertResumable on MemoryRunStore', async () => {
    const store = new MemoryRunStore()
    const bundle = await createAgentRuntime({
      store,
      hosts: stubHosts(),
      env: {},
    })

    expect(bundle.mode.mode).toBe('off')
    expect(bundle.registered).toEqual([
      { graph: 'audit', graphVersion: AUDIT_GRAPH_VERSION },
      { graph: 'brief', graphVersion: BRIEF_GRAPH_VERSION },
      { graph: 'ask', graphVersion: ASK_GRAPH_VERSION },
    ])
    expect(AGENT_CORE_VERSIONS).toMatchObject({
      policy: POLICY_VERSION,
      recordingFormat: RECORDING_FORMAT,
      graphs: {
        audit: 'audit-1',
        brief: 'brief-1',
        ask: 'ask-1',
      },
    })
  })

  it('downgrades propose/enforce to shadow and emits alert when model keys are missing', async () => {
    const store = new MemoryRunStore()
    const alerts: string[] = []
    const bundle = await createAgentRuntime({
      store,
      hosts: stubHosts(),
      env: { GS_AGENT_AUDIT_MODE: 'enforce', GS_AGENT_AUTO_HIDE: 'on' },
      onAlert: (m) => alerts.push(m),
    })

    expect(bundle.mode.mode).toBe('shadow')
    expect(bundle.mode.hideAllowed).toBe(false)
    expect(bundle.mode.downgraded).toBeTruthy()
    expect(alerts.length).toBe(1)
  })

  it('fails assertResumable when a waiting_human run references an unregistered graph version', async () => {
    const store = new MemoryRunStore()
    await store.create({
      id: 'orphan-run-1',
      graph: 'audit',
      graphVersion: 'audit-legacy-0',
      startNode: 'await_human',
      state: {},
    })
    const claimed = await store.claim('orphan-run-1', 'w1', 60_000)
    expect(claimed).not.toBeNull()
    await store.commit(
      { runId: 'orphan-run-1', worker: 'w1', expectedSeq: 0, leaseMs: 60_000 },
      async () => ({
        checkpoint: {
          state: {},
          node: 'execute',
          status: 'waiting_human',
          interrupt: { proposalId: 'p1' },
          step: { node: 'await_human', update: {}, ms: 1 },
        },
        result: undefined,
      }),
    )

    await expect(
      createAgentRuntime({
        store,
        hosts: stubHosts(),
        env: {},
      }),
    ).rejects.toThrow(/audit-legacy-0|unregistered|未注册/i)
  })

  it('passes offline verifyAgentBootstrap probe without keys or network', async () => {
    const res = await verifyAgentBootstrap({})
    expect(res.registered.map((r) => `${r.graph}@${r.graphVersion}`)).toEqual([
      'audit@audit-1',
      'brief@brief-1',
      'ask@ask-1',
    ])
  })
})
