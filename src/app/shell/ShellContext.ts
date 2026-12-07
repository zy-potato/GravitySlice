import { createContext, useContext } from 'react'
import type { AccountView, AuthenticateResult, DmUnread, NotificationUnread, RadiusMeters, SignalView, SliceKey } from '@/data'
import type { useOrigin } from '@/app/nearby/useOrigin'
import type { Me } from '@/app/shell/identity'
import type { WatchedSignal } from '@/app/shell/useJoinWatch'
import type { MeetRoomsState } from '@/app/shell/useMeetRooms'
import type { MySignalsState } from '@/app/shell/useMySignals'
import type { PostSource } from '@/app/shell/postSignal'
import type { ResponseAction, ResponsesEntry } from '@/app/shell/useResponses'
import { CITY_RADIUS, formatRadius } from '@/components/format'

/**
 * 布局层共享状态：定位原点与半径由外壳持有，附近页与电脑右栏的位置卡读同一份（DECISIONS 2026-11-08）。
 * 切到广场 / 消息 / 我的再回来，原点不会丢，也不会重新弹定位。
 */
export interface ShellValue {
  visitorId: string
  /** 本人的代号与头像种子（「我的」身份卡、电脑左栏身份条、导航「我的」图标） */
  me: Me
  /** 当前账号视图（guest / active / pending_deletion，DATA §32.3） */
  account: AccountView | null
  /** 重新拉取当前账号视图 */
  refreshAccount: () => Promise<void>
  /** 就地应用最新账号视图并同步落盘 gs.accounts 与 gs.profile */
  applyAccount: (account: AccountView) => void
  /** 登录/注册切换账号会话（含游客数据合并落盘迁移） */
  switchAccountSession: (result: AuthenticateResult) => Promise<void>
  /** 退出当前正式账号（清除当前会话 id/key/profile，保留 gs.accounts，回到 `/login`） */
  logoutAccount: () => void
  /** 跳转到全屏 `/login` 路由（替代旧登录抽屉，登录后回跳原页，V1.4-4） */
  openLogin: (opts?: { hint?: string; from?: string }) => void
  location: ReturnType<typeof useOrigin>
  radius: RadiusMeters
  setRadius: (radius: RadiusMeters) => void
  /** 附近页当前切片（gs.slice）：放在外壳层，发出信号后切到该切片；也是发起抽屉第 ① 步的缺省值 */
  slice: SliceKey
  setSlice: (slice: SliceKey) => void
  openPlacePicker: () => void
  /** 清掉「最近地点」（内存与 gs.recentPlaces 一起），设置页「清除搜索历史与最近地点」用（DATA §39.3） */
  clearRecentPlaces: () => void
  /** 直接打开发起信号抽屉（游客先经 requireRegistered 拦到登录抽屉，登录后自动续接） */
  openCompose: () => void
  /** 导航栏「发起」：打开双选面板（发起信号 / 发广场帖子，V1.3-3） */
  openComposeMenu: () => void
  /** 打开广场发帖抽屉：已在 /plaza 原地打开，其他路由跳到 /plaza 再打开（游客先拦到登录抽屉） */
  openPostComposer: () => void
  /** 当前是否为正式账号（游客只读 + 分享，V1.3-3 §2） */
  isRegistered: boolean
  /**
   * 游客写拦截（V1.3-3 §4.1；V1.4-4 改为跳转全屏 `/login`）：正式账号直接执行 action；
   * 游客暂存 action 并跳转到 `/login`，登录 / 升级成功后回跳原页并自动续接
   * （换成另一个账号 id 时，为免拿旧身份写入，页面级动作不自动续接，需再点一次）。
   * hint 展示在 `/login` 操作区上方，如「登录后就能回应这条信号。」
   */
  requireRegistered: (action: () => void | Promise<void>, hint?: string) => void
  /**
   * 「转成信号」（DATA §27.5）：打开发起抽屉并按这篇帖子预填（有切片直达第 ③ 步，没有停在第 ① 步），发出时带 sourcePostId。
   * 与 openCompose 分开：openCompose 常直接当 onClick 用，不能多收一个参数
   */
  composeFromPost: (post: PostSource) => void
  /** 我发起的全部信号（createdAt 降序），见 useMySignals */
  mySignals: MySignalsState
  /** 重新拉取我的信号；完成（成功或失败都落到 mySignals）后 resolve，调用方可据此显示进行中 */
  refreshMySignals: () => Promise<void>
  /** 刚发出的信号先放进列表（置顶卡片立刻出现），再后台刷新 */
  addMySignal: (signal: SignalView) => void
  /** 结束一条我的信号：成功 / 失败都会轻提示，返回是否成功 */
  endSignal: (signalId: string) => Promise<boolean>
  /** S3 发起人续时一条我的信号（+30 分钟，限 1 次）：成功 / 失败都会轻提示，返回是否成功 */
  extendSignal: (signalId: string) => Promise<boolean>
  /** 我进行中的信号上「想加入的人」，按信号 id；没有条目时用 responsesFor 推导（DATA §14.5） */
  responses: ReadonlyMap<string, ResponsesEntry>
  /** 重新拉某条信号的「想加入的人」 */
  retryResponses: (signalId: string) => void
  /** 同意 / 婉拒一个回应：成功后就地更新，失败已轻提示；返回是否成功 */
  actOnResponse: (kind: ResponseAction, signalId: string, responseId: string) => Promise<boolean>
  /** 刚举手、已轻提示过的回应 id（约 10 秒）：「想加入的人」里这几行挂上时高亮 */
  freshResponses: ReadonlySet<string>
  /** 每点一次轻提示「去看看」加一：还算「新」的那几行重新高亮一次 */
  revealTick: number
  /** 回应方：respond 成功且为 pending 后开始快查这条信号（DATA §16.4） */
  watchJoin: (signal: WatchedSignal) => void
  /** 回应方：这条信号变成已同意，轻提示「对方同意了」+「去接头」（每条只提示一次） */
  announceAccepted: (signal: Pick<WatchedSignal, 'id' | 'initiator'>) => void
  /** 快查有了结果就加一：附近页据此补查列表 */
  joinSettledTick: number
  /** 改代号：成功后外壳里的 me 与 gs.profile 同步更新；失败 reject DataError（原因内联展示） */
  renameMe: (name: string) => Promise<void>
  /** 我参与的接头房间（lastActivityAt 降序），见 useMeetRooms（DATA §15.3） */
  meetRooms: MeetRoomsState
  /** 重新拉取我的房间 */
  refreshMeetRooms: () => Promise<void>
  /** 「去接头」的房间 id：不传 peerId = 回应方；传 peerId = 发起方与这位回应者。找不到为 null，不显示入口 */
  findMeetRoom: (signalId: string, peerId?: string) => string | null
  /** 每拉黑成功一次加一（DATA §18.10）：附近、搭子列表据此重取；房间列表与我的信号由 notifyBlocked 直接刷新 */
  blockTick: number
  /** 拉黑成功后调用 */
  notifyBlocked: () => void
  /** 每关注/取关/拉黑/切账号时递增（DATA §33）：全站社交计数、关注流与双层标识据此同步 */
  socialTick: number
  /** 关注/取关成功后调用 */
  notifySocialChanged: () => void
  /** 互动通知未读数（DATA §34.6）：15 秒轮询 + 重新可见 + 本机写操作后立即刷新；底栏 / 侧栏徽标与通知筛选共用 */
  notificationUnread: NotificationUnread
  /** 立即重拉未读数 */
  refreshNotificationUnread: () => Promise<void>
  /** 就地应用 markNotificationsRead 等返回的最新未读数（并去抖落盘本机通知） */
  applyNotificationUnread: (unread: NotificationUnread) => void
  /** 私信未读数（DATA §35.5）：normal 计入主导航红点，requests 仅在消息请求入口展示 */
  dmUnread: DmUnread
  /** 当前 visitorId 的私信未读数是否至少完成过一次读取 */
  dmUnreadReady: boolean
  /** 立即重拉私信未读数 */
  refreshDmUnread: () => Promise<void>
  /** 就地应用 markDirectConversationRead 等返回的最新私信未读数 */
  applyDmUnread: (unread: DmUnread) => void
}

/** 附近页置顶「我发起的」卡片的标题 id：发出成功、抽屉关闭后焦点交给它 */
export const PINNED_TITLE_ID = 'my-pinned-title'

/** 接头房间页的地址（DATA §15.3） */
export function meetPath(roomId: string): string {
  return `/meet/${encodeURIComponent(roomId)}`
}

export const ShellContext = createContext<ShellValue | null>(null)

export function useShell(): ShellValue {
  const value = useContext(ShellContext)
  if (!value) throw new Error('useShell 只能在 AppRoot 之内使用')
  return value
}

/** 当前位置的展示名：定位中统一显示「正在定位…」，从不显示坐标 */
export function locationLabelOf(location: ShellValue['location']): string {
  return location.locating ? '正在定位…' : (location.origin?.label ?? '正在定位…')
}

/**
 * 当前范围的展示名（DATA §10.3）：普通半径为「2km 内」；同城为「同城 · 上海」，
 * 原点附近 80km 内没有内置城市（或还没定下原点）时为「同城 · 50km 内」。附近页计数行、空状态与右栏位置卡共用。
 */
export function scopeLabelOf(radius: RadiusMeters, location: ShellValue['location']): string {
  if (radius !== CITY_RADIUS) return `${formatRadius(radius)} 内`
  const city = location.locating ? null : location.origin?.city
  return city ? `同城 · ${city.name}` : '同城 · 50km 内'
}
