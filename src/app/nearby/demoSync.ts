import { exportLocalSession, localData, restoreLocalSession } from '@/data'
import { clearDemoSignals, generateDemoSignals, type DemoResult } from '@/demo'
import { getDataMode, resumeLocalDemoPartner } from '@/app/dataMode'
import type { GridPoint } from '@/app/nearby/useOrigin'
import { storage } from '@/app/storage'

/**
 * 本机演示数据与原点同步（DATA §9.4、§16.5）：记在模块里而不是附近页里。
 * generateDemoSignals 先清后建，会删掉演示信号上的回应、房间与消息，所以同一原点正常只生成一次：
 * 离开附近页再回来（页面重新挂载）不重新生成；只有原点变了、页面重新加载（模块重置）、
 * 隐藏后重新打开演示数据时才生成。
 * M3-3 低-6：同原点长时间停留导致近距离演示信号全部到期时，若当前访客在演示数据上没有进行中的回应
 * 或未只读房间，自动重新生成补充，避免附近列表永远空着。
 */
let demoKey: string | null = null
let lastDemo: DemoResult | null = null
let checking: Promise<void> | null = null

async function hasActiveNearDemoSignal(demo: DemoResult): Promise<boolean> {
  for (let i = 0; i < demo.count; i += 1) {
    const signalId = demo.signalIds[i]
    const ownerId = demo.visitorIds[i]
    if (!signalId || !ownerId) continue
    const signal = await localData.getSignal(ownerId, signalId).catch(() => null)
    if (signal && signal.status === 'active') return true
  }
  return false
}

async function hasLiveDemoInteraction(demo: DemoResult, visitorId?: string): Promise<boolean> {
  const demoSignalIds = new Set(demo.signalIds)
  const viewerId = visitorId ?? storage.getVisitorId()
  if (viewerId) {
    const viewer = await localData.getVisitor(viewerId).catch(() => null)
    if (viewer) {
      const rooms = await localData.listMyMeetRooms(viewerId).catch(() => [])
      if (rooms.some((room) => room.isDemo && !room.readOnly)) return true
      const session = exportLocalSession(viewerId)
      if (session.responses.some((resp) => resp.status === 'pending' && demoSignalIds.has(resp.signalId))) {
        return true
      }
      const mySignals = await localData.listMySignals(viewerId).catch(() => [])
      for (const mySignal of mySignals) {
        if (mySignal.status !== 'active') continue
        const responses = await localData.listResponses(viewerId, mySignal.id).catch(() => [])
        if (responses.some((resp) => resp.status === 'pending' && resp.responder.isDemo)) return true
      }
    }
  }
  // 兜底：即使未传 visitorId 或本机未查到该访客，只要任意演示访客还有未只读房间或待处理回应也不清掉
  for (let i = 0; i < demo.visitorIds.length; i += 1) {
    const demoVisitorId = demo.visitorIds[i]
    if (!demoVisitorId) continue
    const rooms = await localData.listMyMeetRooms(demoVisitorId).catch(() => [])
    if (rooms.some((room) => !room.readOnly)) return true
    const signalId = demo.signalIds[i]
    if (!signalId) continue
    const responses = await localData.listResponses(demoVisitorId, signalId).catch(() => [])
    if (responses.some((resp) => resp.status === 'pending')) return true
  }
  return false
}

/**
 * local / fallback 模式下生成演示数据后，补排本机未结束信号与 pending 演示回应的演示伙伴动作（code C-2）。
 * 与 localPosts.ts restore() 形成双保险：无论 syncDemo 还是 restore 先跑，都能触发且 withDemoPartner.once() 自动去重。
 */
function resumePartnerIfLocal(visitorId?: string): void {
  const mode = getDataMode()
  if (mode === 'site' || mode === 'api') return
  const viewerId = visitorId ?? storage.getVisitorId()
  if (viewerId) resumeLocalDemoPartner(viewerId)
}

async function replenishIfAllExpired(
  origin: GridPoint,
  key: string,
  demo: DemoResult,
  visitorId?: string,
): Promise<void> {
  const mode = getDataMode()
  if (mode === 'api') return
  if (await hasActiveNearDemoSignal(demo)) return
  if (demoKey !== key || lastDemo !== demo) return
  if (await hasLiveDemoInteraction(demo, visitorId)) return
  if (demoKey !== key || lastDemo !== demo) return
  const isLocal = mode !== 'site'
  const viewerId = visitorId ?? storage.getVisitorId()
  // code C-4：generateDemoSignals 内部的 clearDemoSignals -> prune 会移除演示访客关联的 buddies/wishes，
  // 同原点到期补充前先快照，重建后立刻回填，避免无故丢掉已成演示搭子与意愿
  const prev = isLocal && viewerId ? exportLocalSession(viewerId) : null
  lastDemo = generateDemoSignals({ origin })
  if (prev && viewerId && (prev.buddyIds.length > 0 || prev.wishedIds.length > 0)) {
    restoreLocalSession(viewerId, {
      signals: [],
      responses: [],
      blockedIds: [],
      buddyIds: prev.buddyIds,
      wishedIds: prev.wishedIds,
    })
  }
  if (isLocal && viewerId) resumeLocalDemoPartner(viewerId)
}

export function syncDemo(origin: GridPoint, hidden: boolean, visitorId?: string): Promise<void> {
  if (getDataMode() === 'api') return Promise.resolve()
  const key = hidden ? 'hidden' : `${origin.lat},${origin.lng}`
  if (key !== demoKey) {
    if (hidden) {
      clearDemoSignals()
      lastDemo = null
      demoKey = key
    } else {
      lastDemo = generateDemoSignals({ origin })
      demoKey = key
      resumePartnerIfLocal(visitorId)
    }
    return Promise.resolve()
  }
  if (hidden || !lastDemo) return Promise.resolve()
  if (checking) return checking
  const current = lastDemo
  const task = replenishIfAllExpired(origin, key, current, visitorId).finally(() => {
    if (checking === task) checking = null
  })
  checking = task
  return task
}
