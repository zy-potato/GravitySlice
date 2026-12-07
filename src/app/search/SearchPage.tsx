import { useCallback, useEffect, useId, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { ChevronLeft, CloudOff, Search, SearchX, Users, X } from 'lucide-react'
import { clsx as cx } from 'clsx'
import {
  DataError,
  POST_SEARCH_QUERY_MAX,
  data,
  type PostSearchSort,
  type PostView,
  type PostCategory,
  type SliceKey,
  type SocialRelation,
  type UserSearchHit,
} from '@/data'
import { normalizeSearchQuery } from '@/lib/searchText'
import { normalizeTagFilter } from '@/lib/tags'
import { PostFeed, PostFeedSkeleton } from '@/app/plaza/PostCard'
import { categoryLabel } from '@/app/plaza/categories'
import { CategoryChips, SegmentedRadio, SegmentedTabs, type SegmentOption } from '@/app/plaza/PlazaFilters'
import { demoPostCityOf } from '@/app/plaza/plazaSession'
import { usePostToggles, type PostPatch } from '@/app/plaza/usePostToggles'
import { canHistoryBack, errorReason, prepareLocalSocialData } from '@/app/profile/profileHelpers'
import { useSocialRelations } from '@/app/profile/useSocialRelations'
import { UserHitRow } from '@/app/search/UserHitRow'
import { SearchSuggestions, TrendingBoard } from '@/app/search/SearchExplore'
import { suggestionsFor, useSearchTrending } from '@/app/search/trending'
import {
  parseSearchTab,
  postsKey,
  resetSearchSession,
  searchSession,
  type PagedResult,
  type PostsResult,
  type SearchTab,
  type UsersResult,
} from '@/app/search/searchSession'
import { useShell } from '@/app/shell/ShellContext'
import { storage, type SearchHistoryEntry } from '@/app/storage'
import { BackToTop } from '@/components/BackToTop'
import { Button } from '@/components/Button'
import { EmptyState } from '@/components/EmptyState'

type Section<T> =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'error'; reason: string }
  | { status: 'ready'; data: T }

type InlineNote = { kind: 'invalid' | 'rate' | 'stale'; text: string } | null

const IDLE = { status: 'idle' } as const

const TAB_OPTIONS: readonly SegmentOption<SearchTab>[] = [
  { value: 'all', label: '综合', testId: 'search-tab-all' },
  { value: 'posts', label: '帖子', testId: 'search-tab-posts' },
  { value: 'users', label: '用户', testId: 'search-tab-users' },
]

const SORT_OPTIONS: readonly SegmentOption<PostSearchSort>[] = [
  { value: 'relevance', label: '相关', testId: 'search-sort-relevance' },
  { value: 'latest', label: '最新', testId: 'search-sort-latest' },
]

/** 综合栏只露前 3 位用户 */
const ALL_USERS_PREVIEW = 3
/** 有旧结果时，新结果约 300ms 还没到才换成骨架（本机几乎同步，不闪） */
const SLOW_MS = 300
const PANEL_ID = 'search-panel'
const press = 'transition-transform duration-press ease-soft active:scale-[0.97]'

function fresh<T>(page: { items: T[]; nextCursor: string | null }): PagedResult<T> {
  return { items: page.items, nextCursor: page.nextCursor, loadingMore: false, moreError: null }
}

function codeOf(error: unknown): string | undefined {
  return error instanceof DataError ? error.code : undefined
}

/** 触屏设备提交后收起键盘，结果不被挡住；键盘 / 鼠标用户焦点留在输入框 */
function isCoarsePointer(): boolean {
  try {
    return window.matchMedia('(pointer: coarse)').matches
  } catch {
    return false
  }
}

/**
 * 统一搜索页 `/search?q=&tab=all|posts|users`（DATA §37.4）：
 * - 只在提交时搜（回车或「搜索」），不随输入逐字请求；切 tab、切片、排序或「加载更多」才发后续请求，
 *   已取过的结果在会话内复用（综合栏的帖子首页 = 帖子栏「全部 · 相关」那一份）。
 * - 综合：用户前 3 条（更多时「查看全部」）+ 帖子首页；帖子：切片胶囊 +「相关 / 最新」+ 加载更多；用户：复用 searchUsers。
 * - invalid_input 在输入框下方内联；rate_limited 提示「搜索太频繁了，稍后再试」并保留已有结果。
 * - 输入框为空时展示本机搜索历史（gs.searchHistory.<visitorId>，只记首页成功返回的规范化搜索词）。
 */
export function SearchPage() {
  const { visitorId, location, openCompose, blockTick, socialTick, setSlice } = useShell()
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const tab = parseSearchTab(params.get('tab'))
  const urlQuery = normalizeSearchQuery(params.get('q') ?? '')
  const urlTag = normalizeTagFilter(params.get('tag')).value
  const originPoint = location.origin?.point ?? null
  const demoCityId = location.origin ? demoPostCityOf(location.origin.point) : null
  const originCityId = location.origin?.city?.id ?? null

  // 同一访客、同一搜索词才沿用上次的切片 / 排序 / 标签；换了词（含不带 tag= 进入）一律从默认开始（code-v1.2-4b M-1）
  const sameSession = searchSession.visitorId === visitorId && searchSession.query === urlQuery
  const [draft, setDraft] = useState(urlQuery)
  const [shown, setShown] = useState<string | null>(null)
  const [category, setCategory] = useState<PostCategory | null>(() => (sameSession ? searchSession.category : null))
  const [sort, setSort] = useState<PostSearchSort>(() => (sameSession ? searchSession.sort : 'relevance'))
  const [tag, setTag] = useState<string | null>(() => urlTag ?? (sameSession ? searchSession.tag : null))
  const [users, setUsers] = useState<Section<UsersResult>>(IDLE)
  const [posts, setPosts] = useState<Section<PostsResult>>(IDLE)
  const [pending, setPending] = useState(false)
  const [note, setNote] = useState<InlineNote>(null)
  const [history, setHistory] = useState<SearchHistoryEntry[]>(() => storage.getSearchHistory(visitorId))

  const seq = useRef(0)
  /** 卸载后迟到的结果不再改地址（setParams 会把人带回搜索页） */
  const alive = useRef(true)
  const prepared = useRef<{ visitorId: string; promise: Promise<void> } | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const inputId = useId()
  const noteId = useId()
  const suggestListId = useId()
  const [activeSuggestion, setActiveSuggestion] = useState(-1)

  useEffect(() => {
    searchSession.category = category
    searchSession.sort = sort
    searchSession.tag = tag
  }, [category, sort, tag])

  // 换账号：历史按账号隔离，立刻换成新账号自己的
  const [historyOwner, setHistoryOwner] = useState(visitorId)
  if (historyOwner !== visitorId) {
    setHistoryOwner(visitorId)
    setHistory(storage.getSearchHistory(visitorId))
  }

  /** 搜之前先恢复本机帖子、关注边并按原点城市建演示数据（与「找人」同一口径）；每位访客只做一次 */
  function prepare(): Promise<void> {
    if (prepared.current?.visitorId !== visitorId) {
      prepared.current = {
        visitorId,
        promise: prepareLocalSocialData(visitorId, originPoint, demoCityId).catch(() => undefined),
      }
    }
    return prepared.current.promise
  }

  // 探索视图（契约 v1.3-4 §4.5）：热榜 + 同城风向（会话内 5 分钟复用）。
  // 输入框仍是地址栏里的词（带 ?q= 进入或刚提交）时看的是结果，用不到探索视图，不取热榜（code-v1.3-4b 低 1）
  const trendingEnabled = !urlQuery || normalizeSearchQuery(draft) !== urlQuery
  const trending = useSearchTrending(visitorId, originCityId, prepare, blockTick, trendingEnabled)

  function writeUrl(query: string, nextTab: SearchTab, nextTag: string | null) {
    if (!alive.current) return
    const next: Record<string, string> = { q: query }
    if (nextTab !== 'all') next.tab = nextTab
    if (nextTag) next.tag = nextTag
    setParams(next, { replace: true })
  }

  /**
   * 取当前 tab 需要的结果：会话里有就直接用；没有的才请求（综合 = 用户 + 帖子各一次）。
   * force：提交时重新搜，即使是同一个词。record：首页成功返回后写进搜索历史。
   */
  async function run({
    query,
    nextTab,
    nextCategory,
    nextSort,
    nextTag,
    force = false,
    record = false,
  }: {
    query: string
    nextTab: SearchTab
    nextCategory: PostCategory | null
    nextSort: PostSearchSort
    nextTag: string | null
    force?: boolean
    record?: boolean
  }) {
    const ticket = ++seq.current
    const pCategory = nextTab === 'all' ? null : nextCategory
    const pSort = nextTab === 'all' ? 'relevance' : nextSort
    const pKey = postsKey(pCategory, pSort, nextTag)
    const sameQuery = !force && searchSession.visitorId === visitorId && searchSession.query === query
    const cachedUsers = sameQuery ? searchSession.users : null
    const cachedPosts = sameQuery ? (searchSession.posts.get(pKey) ?? null) : null
    const wantUsers = nextTab !== 'posts'
    const wantPosts = nextTab !== 'users'
    const needUsers = wantUsers && !cachedUsers
    const needPosts = wantPosts && !cachedPosts

    if (!needUsers && !needPosts) {
      setUsers(cachedUsers ? { status: 'ready', data: cachedUsers } : IDLE)
      setPosts(cachedPosts ? { status: 'ready', data: cachedPosts } : IDLE)
      setShown(query)
      setPending(false)
      setNote(null)
      writeUrl(query, nextTab, nextTag)
      if (record) setHistory(storage.pushSearchHistory(visitorId, query))
      return
    }

    // 记下当前展示的结果：频控 / 参数错误时原样还原（「保留已有结果」）
    const prevUsers = users
    const prevPosts = posts
    setPending(true)
    setNote(null)
    // 没有旧结果可看的部分立刻给骨架；有旧结果的等一会儿还没到再换
    const toLoading = (hasOld: boolean) => {
      if (needUsers && (!hasOld || prevUsers.status !== 'ready')) setUsers({ status: 'loading' })
      if (needPosts && (!hasOld || prevPosts.status !== 'ready')) setPosts({ status: 'loading' })
    }
    toLoading(true)
    if (!needUsers) setUsers(cachedUsers ? { status: 'ready', data: cachedUsers } : IDLE)
    if (!needPosts) setPosts(cachedPosts ? { status: 'ready', data: cachedPosts } : IDLE)
    const slow = setTimeout(() => {
      if (ticket === seq.current) toLoading(false)
    }, SLOW_MS)

    await prepare()
    const [u, p] = await Promise.allSettled([
      needUsers ? data.searchUsers(visitorId, query) : Promise.resolve(null),
      needPosts ? data.searchPosts(visitorId, query, { category: pCategory, sort: pSort, tag: nextTag }) : Promise.resolve(null),
    ])
    clearTimeout(slow)
    if (ticket !== seq.current) return
    setPending(false)

    const failures = [u, p].flatMap((r) => (r.status === 'rejected' ? [r.reason as unknown] : []))
    const blocking =
      failures.find((error) => codeOf(error) === 'invalid_input') ??
      failures.find((error) => codeOf(error) === 'rate_limited')
    if (blocking !== undefined) {
      const kind = codeOf(blocking) === 'invalid_input' ? 'invalid' : 'rate'
      setNote({ kind, text: errorReason(blocking, '搜索太频繁了，稍后再试') })
      setUsers(prevUsers.status === 'loading' ? IDLE : prevUsers)
      setPosts(prevPosts.status === 'loading' ? IDLE : prevPosts)
      if (kind === 'invalid') inputRef.current?.focus()
      return
    }

    if (!sameQuery) {
      // 换了词（或提交时强制重搜）：会话里的旧结果作废
      resetSearchSession(visitorId, query)
      searchSession.category = nextCategory
      searchSession.sort = nextSort
      searchSession.tag = nextTag
    }

    if (u.status === 'fulfilled' && u.value) {
      const result = fresh<UserSearchHit>(u.value)
      searchSession.users = result
      setUsers({ status: 'ready', data: result })
    } else if (u.status === 'rejected') {
      setUsers({ status: 'error', reason: errorReason(u.reason, '用户没搜出来，请稍后重试') })
    }
    if (p.status === 'fulfilled' && p.value) {
      const result = fresh<PostView>(p.value)
      searchSession.posts.set(pKey, result)
      setPosts({ status: 'ready', data: result })
    } else if (p.status === 'rejected') {
      setPosts({ status: 'error', reason: errorReason(p.reason, '帖子没搜出来，请稍后重试') })
    }

    setShown(query)
    writeUrl(query, nextTab, nextTag)
    searchSession.stale = false
    const anySuccess = (u.status === 'fulfilled' && u.value) || (p.status === 'fulfilled' && p.value)
    if (record && anySuccess) setHistory(storage.pushSearchHistory(visitorId, query))
  }

  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])

  // 首次进入：地址里带着词就搜（会话里有同一个词的结果就直接还原，连滚动位置一起，不重新请求）。
  // StrictMode 下 effect 会跑两遍：靠 started 只搜一次；rAF 不取消，免得第二遍被跳过时焦点 / 滚动丢了
  const started = useRef(false)
  useEffect(() => {
    if (started.current) return
    started.current = true
    if (!urlQuery) {
      // 外壳换页时把焦点交给 h1；空搜索页等它之后再把焦点放进输入框
      requestAnimationFrame(() => inputRef.current?.focus({ preventScroll: true }))
      return
    }
    const restoring = searchSession.visitorId === visitorId && searchSession.query === urlQuery
    if (restoring && searchSession.stale) {
      // 离开期间拉黑或关注关系变了，缓存已作废：词留在输入框里，不自动重搜（不偷扣频控），下面显示历史
      searchSession.returnScrollY = null
      setNote({ kind: 'stale', text: '列表有变动，点「搜索」重新查看结果' })
      return
    }
    void run({ query: urlQuery, nextTab: tab, nextCategory: category, nextSort: sort, nextTag: tag, record: !restoring })
    const y = restoring ? searchSession.returnScrollY : null
    searchSession.returnScrollY = null
    if (y !== null) requestAnimationFrame(() => window.scrollTo(0, y))
    // 只在挂载时跑一次：之后的搜索都由提交、切 tab、切片、排序触发
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // 拉黑、关注关系变化后的缓存作废由外壳统一做（AppRoot → invalidateSearchResults）：当前展示的列表不动，下次切 tab 时重新取

  function submit(event?: FormEvent, raw = draft) {
    event?.preventDefault()
    const query = normalizeSearchQuery(raw)
    if ([...query].length > POST_SEARCH_QUERY_MAX) {
      seq.current += 1
      setPending(false)
      inputRef.current?.focus()
      return
    }
    if (!query) {
      seq.current += 1
      setPending(false)
      setNote({ kind: 'invalid', text: '请输入关键词' })
      inputRef.current?.focus()
      return
    }
    // 支持在搜索框直接输入单个 `#话题` 触发精准标签筛选（P6）
    let nextQuery = query
    let nextTag: string | null = null
    if (query.startsWith('#') && !/\s/.test(query)) {
      const parsed = normalizeTagFilter(query)
      if (parsed.valid && parsed.value) {
        nextTag = parsed.value
        nextQuery = parsed.value
      }
    }
    setTag(nextTag)
    setDraft(nextQuery)
    if (isCoarsePointer()) inputRef.current?.blur()
    void run({ query: nextQuery, nextTab: tab, nextCategory: category, nextSort: sort, nextTag, force: true, record: true })
  }

  function retry(nextTab: SearchTab) {
    if (shown) void run({ query: shown, nextTab, nextCategory: category, nextSort: sort, nextTag: tag })
  }

  function changeTab(next: SearchTab) {
    if (!shown) {
      writeUrl(urlQuery, next, tag)
      return
    }
    void run({ query: shown, nextTab: next, nextCategory: category, nextSort: sort, nextTag: tag })
  }

  function changeCategory(next: PostCategory | null) {
    setCategory(next)
    if (shown) void run({ query: shown, nextTab: 'posts', nextCategory: next, nextSort: sort, nextTag: tag })
  }

  function changeSort(next: PostSearchSort) {
    setSort(next)
    if (shown) void run({ query: shown, nextTab: 'posts', nextCategory: category, nextSort: next, nextTag: tag })
  }

  function clearTag() {
    setTag(null)
    if (shown) void run({ query: shown, nextTab: 'posts', nextCategory: category, nextSort: sort, nextTag: null })
  }

  function clearDraft() {
    seq.current += 1
    setPending(false)
    setDraft('')
    setNote(null)
    inputRef.current?.focus()
  }

  function pickQuery(q: string) {
    setDraft(q)
    submit(undefined, q)
  }

  function pickHistory(entry: SearchHistoryEntry) {
    pickQuery(entry.q)
  }

  /** 热门话题 / 联想里的话题：按 `#话题` 精确筛选帖子（P6），直接看帖子栏 */
  function pickTopic(topicTag: string) {
    const raw = `#${topicTag}`
    setDraft(raw)
    submit(undefined, raw)
  }

  /** 同城风向里的切片：去附近页看这个切片的信号（只有城市级汇总，不带任何位置） */
  function pickCitySlice(next: SliceKey) {
    setSlice(next)
    navigate('/')
  }

  async function loadMoreUsers() {
    if (users.status !== 'ready' || !users.data.nextCursor || users.data.loadingMore || !shown) return
    const cursor = users.data.nextCursor
    const query = shown
    const ticket = seq.current
    setUsers((curr) => (curr.status === 'ready' ? { ...curr, data: { ...curr.data, loadingMore: true, moreError: null } } : curr))
    try {
      const page = await data.searchUsers(visitorId, query, { cursor })
      if (ticket !== seq.current) return
      setUsers((curr) => {
        if (curr.status !== 'ready') return curr
        const seen = new Set(curr.data.items.map((item) => item.user.id))
        const next: UsersResult = {
          items: [...curr.data.items, ...page.items.filter((item) => !seen.has(item.user.id))],
          nextCursor: page.nextCursor,
          loadingMore: false,
          moreError: null,
        }
        if (searchSession.query === query) searchSession.users = next
        return { status: 'ready', data: next }
      })
    } catch (error) {
      if (ticket !== seq.current) return
      setUsers((curr) =>
        curr.status === 'ready'
          ? { ...curr, data: { ...curr.data, loadingMore: false, moreError: errorReason(error, '没加载出来，请稍后重试') } }
          : curr,
      )
    }
  }

  async function loadMorePosts() {
    if (posts.status !== 'ready' || !posts.data.nextCursor || posts.data.loadingMore || !shown) return
    const cursor = posts.data.nextCursor
    const query = shown
    const key = postsKey(category, sort, tag)
    const ticket = seq.current
    setPosts((curr) => (curr.status === 'ready' ? { ...curr, data: { ...curr.data, loadingMore: true, moreError: null } } : curr))
    try {
      const page = await data.searchPosts(visitorId, query, { category, sort, tag, cursor })
      if (ticket !== seq.current) return
      setPosts((curr) => {
        if (curr.status !== 'ready') return curr
        const seen = new Set(curr.data.items.map((item) => item.id))
        const next: PostsResult = {
          items: [...curr.data.items, ...page.items.filter((item) => !seen.has(item.id))],
          nextCursor: page.nextCursor,
          loadingMore: false,
          moreError: null,
        }
        if (searchSession.query === query) searchSession.posts.set(key, next)
        return { status: 'ready', data: next }
      })
    } catch (error) {
      if (ticket !== seq.current) return
      setPosts((curr) =>
        curr.status === 'ready'
          ? { ...curr, data: { ...curr.data, loadingMore: false, moreError: errorReason(error, '没加载出来，请稍后重试') } }
          : curr,
      )
    }
  }

  // 卡片上点同感：改当前列表，也改会话里所有缓存份（综合与帖子栏可能是同一篇）
  const patchPost = useCallback((postId: string, patch: PostPatch) => {
    const update = (items: PostView[]) => items.map((item) => (item.id === postId ? patch(item) : item))
    setPosts((prev) => (prev.status === 'ready' ? { ...prev, data: { ...prev.data, items: update(prev.data.items) } } : prev))
    for (const [key, result] of searchSession.posts) searchSession.posts.set(key, { ...result, items: update(result.items) })
  }, [])
  const { toggleLike } = usePostToggles(visitorId, patchPost)

  const rememberScroll = useCallback(() => {
    searchSession.returnScrollY = window.scrollY
  }, [])

  const postItems = useMemo(() => (posts.status === 'ready' ? posts.data.items : []), [posts])
  const authorIds = useMemo(() => postItems.map((post) => post.author.id), [postItems])
  const relations = useSocialRelations(visitorId, authorIds, socialTick + blockTick)

  function goBack() {
    if (canHistoryBack()) navigate(-1)
    else navigate('/plaza')
  }

  const hasResults = shown !== null || users.status !== 'idle' || posts.status !== 'idle'
  const showHistory = draft.trim() === '' || !hasResults
  // 输入态联想：只在本机算（历史 + 已拉到的话题），输入框里的词和正在展示的结果不同时才出现；
  // 带 ?q= 恢复时结果回来前 shown 为 null，再比一次地址栏里的词，避免联想短暂闪出（code-v1.3-4b 低 3）
  const draftQuery = normalizeSearchQuery(draft)
  const suggestions =
    draftQuery !== (shown ?? '') && draftQuery !== urlQuery
      ? suggestionsFor(draft, history, trending.status === 'ready' ? trending.value : null)
      : []
  /**
   * 超过 20 字即时提示（design-v1.1-5 M-1）：不等提交，也不在下面留着上一个词的结果，免得提示与结果标题对不上。
   * 只看规范化后的码点数，与数据层同一口径；提交按钮不变，点了只是聚焦回输入框。
   */
  const overLimit = [...normalizeSearchQuery(draft)].length > POST_SEARCH_QUERY_MAX
  /** 输入框是 combobox：超 20 字提示时不给联想；高亮项按当前列表长度兜底 */
  const visibleSuggestions = overLimit ? [] : suggestions
  const activeIdx = activeSuggestion < visibleSuggestions.length ? activeSuggestion : -1
  const pickSuggestion = (item: { kind: 'history' | 'topic'; value: string }) => {
    setActiveSuggestion(-1)
    if (item.kind === 'topic') pickTopic(item.value)
    else pickQuery(item.value)
  }
  const shownNote: InlineNote = overLimit ? { kind: 'invalid', text: `搜索词最多 ${POST_SEARCH_QUERY_MAX} 字` } : note
  const invalid = shownNote?.kind === 'invalid'

  return (
    <div data-testid="search-page">
      <header className="sticky top-0 z-20 border-b border-line bg-bg">
        <h1 tabIndex={-1} className="sr-only">
          搜索
        </h1>
        <form
          role="search"
          aria-label="搜索帖子和用户"
          noValidate
          onSubmit={submit}
          className="flex h-14 items-center gap-1 pr-2 pl-2"
        >
          <button
            type="button"
            onClick={goBack}
            aria-label="返回"
            data-testid="search-back"
            className={cx(
              'focus-ring flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-card text-text',
              press,
            )}
          >
            <ChevronLeft size={20} strokeWidth={1.5} aria-hidden />
          </button>
          <div className="relative min-w-0 flex-1">
            <Search
              size={18}
              strokeWidth={1.5}
              aria-hidden
              className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-text-secondary"
            />
            <label htmlFor={inputId} className="sr-only">
              搜索帖子和用户
            </label>
            <input
              ref={inputRef}
              id={inputId}
              type="search"
              inputMode="search"
              enterKeyHint="search"
              autoComplete="off"
              spellCheck={false}
              maxLength={40}
              placeholder="搜帖子或用户"
              value={draft}
              onChange={(event) => {
                setDraft(event.target.value)
                setActiveSuggestion(-1)
                if (invalid) setNote(null)
              }}
              role="combobox"
              aria-autocomplete="list"
              aria-expanded={visibleSuggestions.length > 0}
              aria-controls={visibleSuggestions.length > 0 ? suggestListId : undefined}
              aria-activedescendant={activeIdx >= 0 ? `${suggestListId}-${activeIdx}` : undefined}
              onKeyDown={(event) => {
                const n = visibleSuggestions.length
                if (n === 0 || event.nativeEvent.isComposing) return
                if (event.key === 'ArrowDown') {
                  event.preventDefault()
                  setActiveSuggestion(activeIdx < 0 ? 0 : (activeIdx + 1) % n)
                } else if (event.key === 'ArrowUp') {
                  event.preventDefault()
                  setActiveSuggestion(activeIdx <= 0 ? n - 1 : activeIdx - 1)
                } else if (event.key === 'Enter' && activeIdx >= 0) {
                  const item = visibleSuggestions[activeIdx]
                  if (!item) return
                  event.preventDefault()
                  pickSuggestion(item)
                } else if (event.key === 'Escape' && activeIdx >= 0) {
                  event.preventDefault()
                  setActiveSuggestion(-1)
                }
              }}
              aria-invalid={invalid || undefined}
              aria-describedby={shownNote ? noteId : undefined}
              data-testid="search-input"
              className={cx(
                'focus-ring h-11 w-full rounded-card bg-subtle pr-11 pl-10 text-base outline-none placeholder:text-text-secondary',
                'transition-[box-shadow] duration-micro',
                '[&::-webkit-search-cancel-button]:appearance-none [&::-webkit-search-decoration]:appearance-none',
                invalid && 'shadow-[inset_0_0_0_1.5px_var(--danger)] focus-visible:ring-text-secondary!',
              )}
            />
            {draft ? (
              <button
                type="button"
                onClick={clearDraft}
                aria-label="清空输入"
                data-testid="search-clear"
                className="focus-ring absolute top-0 right-0 flex size-11 cursor-pointer items-center justify-center rounded-card text-text-secondary transition-colors duration-micro hover:text-text"
              >
                <X size={18} strokeWidth={1.5} aria-hidden />
              </button>
            ) : null}
          </div>
          <Button
            type="submit"
            variant="plain"
            className="px-3"
            aria-busy={pending || undefined}
            data-testid="search-submit"
          >
            搜索
          </Button>
        </form>
      </header>

      <div className="px-4 pt-3">
        {shownNote ? (
          <p
            id={noteId}
            role="alert"
            data-testid={
              shownNote.kind === 'invalid'
                ? 'search-error'
                : shownNote.kind === 'rate'
                  ? 'search-rate-limited'
                  : 'search-stale'
            }
            className={cx(
              'mb-3 px-4 text-xs text-pretty',
              shownNote.kind === 'invalid' ? 'text-danger' : 'text-text-secondary',
            )}
          >
            {shownNote.text}
          </p>
        ) : null}

        <p aria-live="polite" className="sr-only" data-testid="search-suggestions-live">
          {visibleSuggestions.length > 0 ? `${visibleSuggestions.length} 条联想，可用上下键选择` : ''}
        </p>
        <SearchSuggestions
          id={suggestListId}
          items={visibleSuggestions}
          activeIndex={activeIdx}
          onPick={pickSuggestion}
        />
        {overLimit ? null : showHistory ? (
          <>
            <SearchHistory
              entries={history}
              onPick={pickHistory}
              onRemove={(entry) => setHistory(storage.removeSearchHistory(visitorId, entry.q))}
              onClear={() => {
                storage.clearSearchHistory(visitorId)
                setHistory([])
                inputRef.current?.focus()
              }}
            />
            <TrendingBoard
              state={trending}
              onPickTopic={pickTopic}
              onOpenPost={rememberScroll}
              onPickSlice={pickCitySlice}
            />
          </>
        ) : (
          <>
            <SegmentedTabs
              options={TAB_OPTIONS}
              value={tab}
              panelId={PANEL_ID}
              label="搜索结果分类"
              testId="search-tabs"
              onChange={changeTab}
            />
            <p role="status" className="sr-only">
              {resultAnnouncement(tab, users, posts)}
            </p>
            <div
              id={PANEL_ID}
              role="tabpanel"
              aria-labelledby={`search-tab-${tab}`}
              aria-busy={pending}
              className="mt-4"
            >
              {tab === 'all' ? (
                <AllPanel
                  query={shown ?? draft}
                  users={users}
                  posts={posts}
                  relations={relations}
                  onOpen={rememberScroll}
                  onToggleLike={toggleLike}
                  onSeeUsers={() => changeTab('users')}
                  onSeePosts={() => changeTab('posts')}
                  onRetry={() => retry('all')}
                  onCompose={openCompose}
                />
              ) : tab === 'posts' ? (
                <PostsPanel
                  posts={posts}
                  category={category}
                  sort={sort}
                  tag={tag}
                  relations={relations}
                  onCategory={changeCategory}
                  onSort={changeSort}
                  onClearTag={clearTag}
                  onOpen={rememberScroll}
                  onToggleLike={toggleLike}
                  onMore={() => void loadMorePosts()}
                  onRetry={() => retry('posts')}
                  onCompose={openCompose}
                />
              ) : (
                <UsersPanel
                  users={users}
                  onOpen={rememberScroll}
                  onMore={() => void loadMoreUsers()}
                  onRetry={() => retry('users')}
                />
              )}
            </div>
          </>
        )}
      </div>
      <BackToTop />
    </div>
  )
}

function resultAnnouncement(tab: SearchTab, users: Section<UsersResult>, posts: Section<PostsResult>): string {
  const u = users.status === 'ready' ? users.data.items.length : null
  const p = posts.status === 'ready' ? posts.data.items.length : null
  if (tab === 'users') return u === null ? '' : u > 0 ? `找到 ${u} 位用户` : '没有找到相关用户'
  if (tab === 'posts') return p === null ? '' : p > 0 ? `找到 ${p} 篇帖子` : '没有找到相关帖子'
  if (u === null || p === null) return ''
  return u + p === 0 ? '没有找到相关内容' : `找到 ${u} 位用户、${p} 篇帖子`
}

/** 输入框为空时：最近搜索（单删 + 清空，不二次确认）；没有历史时一段怎么搜的说明 */
function SearchHistory({
  entries,
  onPick,
  onRemove,
  onClear,
}: {
  entries: readonly SearchHistoryEntry[]
  onPick: (entry: SearchHistoryEntry) => void
  onRemove: (entry: SearchHistoryEntry) => void
  onClear: () => void
}) {
  if (entries.length === 0) {
    // 探索页下方还有热榜：没有历史时只留一行怎么搜的说明，不再占一整张空状态卡
    return (
      <p className="flex items-start gap-2 px-4 text-xs text-text-secondary text-pretty" data-testid="search-history-empty">
        <Search size={14} strokeWidth={1.5} className="mt-px shrink-0" aria-hidden />
        <span>帖子标题、正文和用户昵称都搜得到；多个关键词用空格隔开，会同时匹配。输入 #话题 可以按话题找帖子。</span>
      </p>
    )
  }
  return (
    <section aria-labelledby="search-history-heading" data-testid="search-history">
      <div className="flex min-h-11 items-center justify-between gap-2">
        <h2 id="search-history-heading" className="px-4 text-xs text-text-secondary">
          最近搜索
        </h2>
        <Button
          type="button"
          variant="text"
          data-testid="search-history-clear"
          onClick={onClear}
          className="-mr-1 h-11 px-3 text-xs"
        >
          清空
        </Button>
      </div>
      <ul className="divide-y divide-line overflow-hidden rounded-card bg-surface">
        {entries.map((entry, idx) => {
          const first = idx === 0
          const last = idx === entries.length - 1
          return (
            <li key={entry.q} data-testid="search-history-item" className="flex items-stretch">
              <button
                type="button"
                onClick={() => onPick(entry)}
                className={cx(
                  'focus-ring-inset flex min-h-11 min-w-0 flex-1 cursor-pointer items-center py-2.5 pl-4 text-left text-sm text-text',
                  'transition-colors duration-micro hover:bg-subtle',
                  first && 'rounded-tl-card',
                  last && 'rounded-bl-card',
                )}
              >
                <span className="truncate">{entry.q}</span>
              </button>
              <button
                type="button"
                onClick={() => onRemove(entry)}
                aria-label={`删除「${entry.q}」`}
                data-testid="search-history-remove"
                className={cx(
                  'focus-ring-inset flex w-11 shrink-0 cursor-pointer items-center justify-center text-text-secondary',
                  'transition-colors duration-micro hover:bg-subtle hover:text-text',
                  first && 'rounded-tr-card',
                  last && 'rounded-br-card',
                )}
              >
                <X size={18} strokeWidth={1.5} aria-hidden />
              </button>
            </li>
          )
        })}
      </ul>
    </section>
  )
}

/** 与用户行同结构的占位 */
function UsersSkeleton({ rows = 3 }: { rows?: number }) {
  return (
    <div
      role="status"
      aria-label="正在搜索用户"
      data-testid="search-users-skeleton"
      className="divide-y divide-line overflow-hidden rounded-card bg-surface"
    >
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex motion-safe:animate-pulse items-center gap-3 px-4 py-3">
          <span className="size-10 shrink-0 rounded-full bg-subtle" />
          <span className="flex min-w-0 flex-1 flex-col gap-2">
            <span className="h-3.5 w-1/3 rounded-full bg-subtle" />
            <span className="h-3 w-1/2 rounded-full bg-subtle" />
          </span>
        </div>
      ))}
    </div>
  )
}

function SectionError({ title, reason, onRetry, testId }: { title: string; reason: string; onRetry: () => void; testId: string }) {
  return (
    <div className="rounded-card bg-surface" data-testid={testId}>
      <EmptyState
        icon={CloudOff}
        title={title}
        description={reason}
        action={
          <Button variant="secondary" className="px-6" onClick={onRetry}>
            重试
          </Button>
        }
      />
    </div>
  )
}

function SectionHead({ id, title, action }: { id: string; title: string; action?: ReactNode }) {
  return (
    <div className="mb-1 flex min-h-9 items-center justify-between gap-2">
      <h2 id={id} className="px-4 text-xs text-text-secondary">
        {title}
      </h2>
      {action}
    </div>
  )
}

/** 用户行自成一张卡片（加载更多在卡片外），首末行补圆角，键盘内描边焦点环四角完整 */
function UserRows({ items, testId }: { items: readonly UserSearchHit[]; testId: string }) {
  return (
    <ul data-testid={testId} className="divide-y divide-line overflow-hidden rounded-card bg-surface">
      {items.map((hit, idx) => (
        <UserHitRow
          key={hit.user.id}
          hit={hit}
          testId="search-user-row"
          roundedTop={idx === 0}
          roundedBottom={idx === items.length - 1}
        />
      ))}
    </ul>
  )
}

function LoadMore({
  result,
  testId,
  onMore,
}: {
  result: { loadingMore: boolean; moreError: string | null }
  testId: string
  onMore: () => void
}) {
  return (
    <div className="mt-3">
      {result.moreError ? (
        <p role="alert" className="mb-2 text-center text-xs text-text-secondary">
          {result.moreError}
        </p>
      ) : null}
      <Button
        type="button"
        variant="secondary"
        data-testid={testId}
        aria-busy={result.loadingMore || undefined}
        aria-disabled={result.loadingMore || undefined}
        onClick={onMore}
        className="w-full"
      >
        {result.loadingMore ? '正在加载…' : result.moreError ? '重试' : '加载更多'}
      </Button>
    </div>
  )
}

interface FeedHandlers {
  relations: ReadonlyMap<string, SocialRelation>
  onOpen: () => void
  onToggleLike: (post: PostView) => void
}

function AllPanel({
  query,
  users,
  posts,
  relations,
  onOpen,
  onToggleLike,
  onSeeUsers,
  onSeePosts,
  onRetry,
  onCompose,
}: FeedHandlers & {
  query: string
  users: Section<UsersResult>
  posts: Section<PostsResult>
  onSeeUsers: () => void
  onSeePosts: () => void
  onRetry: () => void
  onCompose: () => void
}) {
  const userCount = users.status === 'ready' ? users.data.items.length : -1
  const postCount = posts.status === 'ready' ? posts.data.items.length : -1
  if (userCount === 0 && postCount === 0) {
    return (
      <div className="rounded-card bg-surface" data-testid="search-empty">
        <EmptyState
          icon={SearchX}
          titleClassName="break-keep wrap-anywhere"
          title={`没有找到「${query}」相关的内容`}
          description="换个关键词试试，或者直接发起一个，附近想做同一件事的人会看到。"
          action={
            <Button variant="secondary" className="px-6" onClick={onCompose}>
              发起一个
            </Button>
          }
        />
      </div>
    )
  }
  if (users.status === 'error' && posts.status === 'error') {
    return <SectionError title="搜索没完成" reason={posts.reason} onRetry={onRetry} testId="search-error-state" />
  }

  const previewUsers = users.status === 'ready' ? users.data.items.slice(0, ALL_USERS_PREVIEW) : []
  const moreUsers =
    users.status === 'ready' && (users.data.items.length > ALL_USERS_PREVIEW || users.data.nextCursor !== null)

  return (
    <div className="flex flex-col gap-6">
      {users.status === 'loading' ? (
        <section aria-label="用户">
          <SectionHead id="search-all-users" title="用户" />
          <UsersSkeleton rows={2} />
        </section>
      ) : users.status === 'error' ? (
        <section aria-labelledby="search-all-users">
          <SectionHead id="search-all-users" title="用户" />
          <div className="flex items-center justify-between gap-3 rounded-card bg-surface py-1 pr-1 pl-4">
            <p className="min-w-0 text-xs text-text-secondary text-pretty">{users.reason}</p>
            <Button variant="text" className="px-3 text-xs" onClick={onRetry}>
              重试
            </Button>
          </div>
        </section>
      ) : previewUsers.length > 0 ? (
        <section aria-labelledby="search-all-users" data-testid="search-all-users">
          <SectionHead
            id="search-all-users"
            title="用户"
            action={
              moreUsers ? (
                <Button
                  type="button"
                  variant="text"
                  data-testid="search-see-all-users"
                  onClick={onSeeUsers}
                  className="-my-1 -mr-1 h-11 px-3 text-xs"
                >
                  查看全部用户
                </Button>
              ) : null
            }
          />
          <div onClickCapture={onOpen}>
            <UserRows items={previewUsers} testId="search-all-user-list" />
          </div>
        </section>
      ) : null}

      <section aria-labelledby="search-all-posts" data-testid="search-all-posts">
        <SectionHead id="search-all-posts" title="帖子" />
        {posts.status === 'loading' ? (
          <PostFeedSkeleton label="正在搜索帖子" />
        ) : posts.status === 'error' ? (
          <SectionError title="帖子没搜出来" reason={posts.reason} onRetry={onRetry} testId="search-posts-error" />
        ) : posts.status === 'ready' && posts.data.items.length === 0 ? (
          <p className="rounded-card bg-surface px-4 py-3 text-sm text-text-secondary" data-testid="search-posts-none">
            没有找到相关帖子
          </p>
        ) : posts.status === 'ready' ? (
          <>
            <PostFeed posts={posts.data.items} relations={relations} onOpen={onOpen} onToggleLike={onToggleLike} />
            {posts.data.nextCursor ? (
              <Button
                type="button"
                variant="secondary"
                data-testid="search-see-all-posts"
                onClick={onSeePosts}
                className="mt-1 w-full"
              >
                查看全部帖子
              </Button>
            ) : null}
          </>
        ) : null}
      </section>
    </div>
  )
}

function PostsPanel({
  posts,
  category,
  sort,
  tag,
  relations,
  onCategory,
  onSort,
  onClearTag,
  onOpen,
  onToggleLike,
  onMore,
  onRetry,
  onCompose,
}: FeedHandlers & {
  posts: Section<PostsResult>
  category: PostCategory | null
  sort: PostSearchSort
  tag: string | null
  onCategory: (category: PostCategory | null) => void
  onSort: (sort: PostSearchSort) => void
  onClearTag: () => void
  onMore: () => void
  onRetry: () => void
  onCompose: () => void
}) {
  const count = posts.status === 'ready' ? posts.data.items.length : null
  return (
    <div className="flex flex-col gap-3">
      <CategoryChips value={category} onChange={onCategory} label="内容分区" testId="search-post-categories" wrap />
      <div className="flex items-center justify-between gap-3">
        <div className={cx('flex min-w-0 items-center gap-2', !tag && 'pl-4')}>
          {tag ? (
            // 话题筛选与排序同一行：整颗胶囊就是「取消」按钮，命中区 44 高（原来只有 16px 的叉）
            <div className="min-w-0" data-testid="search-active-tag">
              <button
                type="button"
                onClick={onClearTag}
                aria-label={`取消标签 #${tag} 筛选`}
                data-testid="search-clear-tag"
                className={cx('group flex h-11 max-w-full min-w-0 cursor-pointer items-center outline-none', press)}
              >
                <span className="inline-flex h-8 min-w-0 items-center gap-1 rounded-full border border-line-strong bg-surface pr-2 pl-3 text-xs font-medium text-text transition-colors duration-micro group-hover:bg-subtle group-focus-visible:ring-2 group-focus-visible:ring-focus-ring group-focus-visible:ring-offset-2 group-focus-visible:ring-offset-bg">
                  <span className="truncate">#{tag}</span>
                  <X size={14} strokeWidth={1.5} className="shrink-0 text-text-secondary" aria-hidden />
                </span>
              </button>
            </div>
          ) : null}
          <p className="shrink-0 text-xs text-text-secondary tnum" aria-hidden>
            {count === null ? '' : count === 0 ? '' : posts.status === 'ready' && posts.data.nextCursor ? `已显示 ${count} 篇` : `共 ${count} 篇`}
          </p>
        </div>
        <SegmentedRadio options={SORT_OPTIONS} value={sort} label="排序" testId="search-post-sort" onChange={onSort} />
      </div>
      <div>
        {posts.status === 'loading' || posts.status === 'idle' ? (
          <PostFeedSkeleton label="正在搜索帖子" />
        ) : posts.status === 'error' ? (
          <SectionError title="帖子没搜出来" reason={posts.reason} onRetry={onRetry} testId="search-posts-error" />
        ) : posts.data.items.length === 0 ? (
          <div className="rounded-card bg-surface" data-testid="search-posts-empty">
            <EmptyState
              icon={SearchX}
              titleClassName="break-keep wrap-anywhere"
              title={
                category
                  ? `「${categoryLabel(category)}」里没有找到相关帖子`
                  : tag
                    ? `还没有带 #${tag} 的帖子`
                    : '没有找到相关帖子'
              }
              description={
                category
                  ? '看看全部分区，或者换个关键词。'
                  : tag
                    ? '去掉话题按关键词再搜，或者直接发起一个。'
                    : '换个关键词试试，或者把想做的事直接发起一个。'
              }
              action={
                category ? (
                  <Button variant="secondary" className="px-6" onClick={() => onCategory(null)}>
                    看全部分区
                  </Button>
                ) : tag ? (
                  <div className="flex flex-col items-center gap-2">
                    <Button variant="secondary" className="px-6" onClick={onClearTag}>
                      去掉话题再搜
                    </Button>
                    <Button variant="text" className="px-6" onClick={onCompose}>
                      发起一个
                    </Button>
                  </div>
                ) : (
                  <Button variant="secondary" className="px-6" onClick={onCompose}>
                    发起一个
                  </Button>
                )
              }
            />
          </div>
        ) : (
          <>
            <PostFeed posts={posts.data.items} relations={relations} onOpen={onOpen} onToggleLike={onToggleLike} />
            {posts.data.nextCursor ? <LoadMore result={posts.data} testId="search-posts-load-more" onMore={onMore} /> : null}
          </>
        )}
      </div>
    </div>
  )
}

function UsersPanel({
  users,
  onOpen,
  onMore,
  onRetry,
}: {
  users: Section<UsersResult>
  onOpen: () => void
  onMore: () => void
  onRetry: () => void
}) {
  if (users.status === 'loading' || users.status === 'idle') return <UsersSkeleton />
  if (users.status === 'error') {
    return <SectionError title="用户没搜出来" reason={users.reason} onRetry={onRetry} testId="search-users-error" />
  }
  if (users.data.items.length === 0) {
    return (
      <div className="rounded-card bg-surface" data-testid="search-users-empty">
        <EmptyState
          icon={Users}
          titleClassName="break-keep wrap-anywhere"
          title="没有找到相关用户"
          description="可以核对昵称，或改用完整引力号直达。设置了不让昵称搜到的人不会出现在这里。"
        />
      </div>
    )
  }
  return (
    <div onClickCapture={onOpen}>
      <UserRows items={users.data.items} testId="search-user-list" />
      {users.data.nextCursor ? <LoadMore result={users.data} testId="search-users-load-more" onMore={onMore} /> : null}
    </div>
  )
}
