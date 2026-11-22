# 独立代码与安全审查：线上 Qoder 500 紧急修复 + 地点搜索城市偏置 + 轻提示时长收紧

- **日期**：2026-11-22
- **审查范围**：当前工作区未提交改动（`git diff` 共 21 个修改文件 + 新增 `tests/unit/site.prod-500-hotfix.test.ts`）
- **验证命令**：`pnpm typecheck`（通过）、`pnpm lint`（通过）、`pnpm test`（53 文件全过，1961 passed / 28 skipped，未跑 Playwright E2E）
- **总体结论**：**需修改**（存在 1 项中严重度安全/隐私边界缺失：`body.city` 未拦截坐标字符串与控制字符，修复改动量极小，补齐后可合并）

---

## 一、四维度总评

| 维度 | 结论 | 摘要 |
| --- | --- | --- |
| **A. 位置隐私（红线）** | **需修改** | 视图/DOM/localStorage/响应体均无坐标泄露；前端三处调用仅传内置城市名。但后端 `POST /api/places/search` 与 `createSiteApi.searchPlaces` 对 `city` 仅做 `trim`+截断，**未拦截坐标串（如 `"121.473701,31.230416"`）**，存在被直接调用或误传透传给高德的边界缺口。 |
| **B. 安全与构建产物** | **需修改** | `sites/functions/index.ts:17` 保持 `dev: false`；`src/` 无高德域名或密钥泄露；`.claude/` 未动；但 `body.city` 未过滤 ASCII/Unicode 控制字符（`\u0000-\u001F`、`\u007F`、双向控制符），可被编码进上游高德 URL。 |
| **C. 契约与正确性** | **通过** | Qoder 单次查询 ≤1000 行全覆盖经逐条核查无遗漏；`marksOfVisitor`、`imageByteRows`、`countRows`、`imageBytes` 边界均准确无死循环/越界；`citylimit=false` 不阻断全国搜索；轻提示 1000ms / 2500ms 全站一致无遗漏。 |
| **D. 性能与工程质量** | **通过** | 无多余瀑布或内存泄漏；`marksOfVisitor` 对普通用户（<1000 条）仍只查 1 次库；仅 2 处低严重度工程建议（内存实现 `options.city` 单测补齐、`ComposeDrawer` `searchMore` 对齐 `useMemo`）。 |

---

## 二、重点专项核查记录

### 1. Qoder 单次查询 ≤1000 行全覆盖（`sites/functions/routes.mjs`、`probe.mjs`、`index.ts`）
- **全量 `.select()` / `.limit()` / `.range()` 扫描**：核查 `routes.mjs` 与 `probe.mjs` 全部查询，所有 `.select()` 均带显式 `.limit()` 或 `.range()`，单次行数跨度均 `<= 1000`（`DB_MAX_ROWS`）；假库 `MAX_QUERY_ROWS = 1000` 守卫开启后全量 53 个单测文件 1961 条用例全过。
- **`marksOfVisitor`（`sites/functions/routes.mjs:519-531`）**：
  - `for (let from = 0; from < limit; from += DB_MAX_ROWS)`，`to = Math.min(from + DB_MAX_ROWS, limit) - 1`，`step = to - from + 1`。
  - `limit = 2000` 时依次执行 `range(0, 999)`（step=1000）与 `range(1000, 1999)`（step=1000），无 off-by-one、无死循环；`<1000` 条时 `batch.length < step` 首轮即 `break`。
- **`imageByteRows`（`sites/functions/routes.mjs:100, 575-589`）**：
  - `IMAGE_SCAN_PAGE = DB_MAX_ROWS - 1 = 999`，单次查询 `limit(IMAGE_SCAN_PAGE + 1) = limit(1000)`。
  - **关键边界推演（`after !== null` 且 `got.length === 1000`、`got[0].id === after` 被过滤后 `fresh.length === 999`）**：
    - `rows.push(...fresh.slice(0, 999))` 完整收下全部 999 条新行，无遗漏；
    - `if (got.length <= 999)` 为 `false`（因为 `got[0]` 占了 1 槽，无法确认后面是否还有第 1000 条新行）；
    - `after = fresh[998]?.id ?? null` 严格取到本页最后一条已入库记录的 `id`（因 `id` 为主键且升序，必严格大于旧 `after`）；
    - 若后续已无更多行，下一页 `gte('id', after)` 返回 `[after]`（长度 `1 <= 999`），`fresh = []`，直接返回 `rows`（仅在恰好 999 整数倍时多 1 次收尾查询，零漏行、零重复）；
    - 若并发删除了 `after`，`fresh.length === 1000`，`slice(0, 999)` 取前 999 条，`after = fresh[998].id`，下一页从 `fresh[998]` 起不漏不重；
    - 总页数受 `IMAGE_SCAN_PAGES = 50` 有界限制（最多 49,950 行），翻不完 fail-closed 返回 `null`，无死循环风险。
- **`countRows`（`sites/functions/routes.mjs:234-243, 538-543, 657-662`）**：
  - 仅在 `count: 'exact'` 未返回数字时触发；每次 `range(page * 1000, page * 1000 + 999)` 跨度恒为 1000，页数上限 `COUNT_FALLBACK_PAGES = 50`（最多 50,000 行），无越界与死循环。
- **`imageBytes`（`sites/functions/routes.mjs:3175-3190`）**：
  - 新增 `count >= DB_MAX_ROWS` 防御，保证合法 `count ∈ [1, 999]`，传入 `store.chunksOf(meta.id, count)` 的 `limit(count + 1)` 恒 `<= 1000`。
- **`sites/functions/index.ts:17`**：确认保持 `dev: false`。

### 2. 位置隐私与高德搜索城市偏置（`routes.mjs`、`src/data/**`、`src/app/**`）
- **前端调用方（`AppRoot.tsx:343-350`、`ComposeDrawer.tsx:53-58`、`PostComposer.tsx:862-865`）**：仅传 `origin?.city?.name` 或 `findCity(cityId)?.name`（粗粒度城市名），不传坐标。
- **不阻断全国搜索**：`sites/functions/routes.mjs:1517-1521` 在传 `city` 时明确设置 `textParams.citylimit = 'false'`；未传 `city` 时不附带 `city`/`citylimit`；回退 `/v3/geocode/geo` 仅传 `city`（不传 `citylimit`），与 `docs/DATA.md §19.2` 一致。
- **内存与站点契约**：`src/data/store.ts:2375-2399` 支持 `options?: PlaceSearchOptions`，优先排匹配 `city` 的条目并保留其余城市，坐标仍经 100m 网格吸附，与 `src/data/site.ts` 契约一致。
- **缺陷**：见下方「问题 #1」。

### 3. 轻提示时长收紧（`src/components/AppToaster.tsx`、`src/app/**`）
- `src/components/AppToaster.tsx:54` 全局 `<Toaster duration={1000} ... />` 生效。
- 全仓检索所有 `toast(` / `toast.*(` 与 `action:` / `duration:`：
  - **4 处带操作按钮的轻提示**全部显式设 `duration: 2500`：`src/app/shell/useResponses.ts:139`、`src/app/shell/useJoinWatch.tsx:61`、`src/app/plaza/PlazaPage.tsx:196`、`src/app/plaza/PlazaPage.tsx:211`。
  - **其余全部纯告知轻提示**均已移除自定义 `duration`（含 `MeetRoomPage.tsx`、`NearbyPage.tsx`、`useOrigin.ts`、`AppRoot.tsx`），统一继承 `1000ms`，无遗漏与副作用，与 `docs/DESIGN.md` 口径一致。

---

## 三、问题清单与修改建议

### [中] A / B-1：`body.city` 未拦截坐标字符串与控制字符，可能直接透传给高德
- **位置**：
  - `sites/functions/routes.mjs:1513-1515`
  - `src/data/site.ts:775-777`
- **现状问题**：
  - `routes.mjs:1514-1515` 仅写：
    ```js
    const rawCity = typeof body.city === 'string' ? body.city.trim() : ''
    const city = rawCity ? clip(rawCity, PLACE_CITY_MAX) : ''
    ```
  - 当接口收到 `body.city = "121.473701,31.230416"`（恰好 20 字）或 `"31.2304,121.4737"` 时，会原样拼进高德 `/v3/place/text` 与 `/v3/geocode/geo` 的 `city` 参数；
  - 当收到含控制字符的字符串如 `"上海\u0000\u001f"`、`"上\r\n海"`、`"\u202E上海"` 时，`.trim()` 无法清除中间控制字符，会经 `URLSearchParams` 编码后发往高德；
  - `src/data/site.ts:775-777` 同样未做清洗。
- **具体改法**：
  1. 在 `sites/functions/routes.mjs`（`placeQuery` 附近）新增 `placeCity(value)` 并替换 `1514-1515`：
     ```js
     /** 可选粗粒度城市偏置（DATA §19.2）：仅允许文字/空格/间隔号/连字符，拒收控制字符与数字/标点（防坐标串透传高德） */
     const PLACE_CITY_RE = /^[\p{L} ·\-]+$/u
     function placeCity(value) {
       if (typeof value !== 'string') return ''
       const trimmed = value.trim()
       if (!trimmed || /[\u0000-\u001F\u007F]/.test(trimmed)) return ''
       const cleaned = clip(normalizeLine(trimmed), PLACE_CITY_MAX)
       return cleaned && PLACE_CITY_RE.test(cleaned) ? cleaned : ''
     }
     ```
     并在 `searchPlaces` 中改为 `const city = placeCity(body.city)`。
  2. 在 `src/data/site.ts:775-777` 同步做同等纵深防御（仅当清洗后匹配 `/^[\p{L} ·\-]+$/u` 且不含控制字符时才写入 `body.city`）。
  3. 在 `tests/unit/site.places.test.ts` 与 `tests/unit/site.api.places.test.ts` 补单测：传入 `city: '121.473701,31.230416'`、`city: '31.23,121.47'`、`city: '上海\u0000'`、`city: '上\r\n海'`、`city: '上海\u001f'` 时，上游均不附带 `city` 与 `citylimit`（且不报错，平稳回退为全国搜索）。

---

### [低] C-1：内存实现 `createMemoryStore.searchPlaces` 的 `options.city` 排序偏置缺少单测覆盖
- **位置**：`src/data/store.ts:2375-2399`、`tests/support/contract-suite.ts`
- **问题**：新增了 `options.city` 优先排序且保留异地结果的逻辑（含去末尾「市」归一化），但目前新增测试只覆盖了 `routes.mjs` 与 `site.ts`，未测 `createMemoryStore` 的该分支。
- **改法**：在 `tests/unit/`（如 `site.places.test.ts` 或内存数据测试）补 1 条用例，验证传 `{ city: '上海市' }` / `{ city: '上海' }` 时匹配城市排在前面、其他城市仍保留且总量不超过 `PLACE_HITS_MAX`。

### [低] C-2：`marksOfVisitor` 仅按 `created_at DESC` 做 offset 分页的同时间戳理论边界
- **位置**：`sites/functions/routes.mjs:525-526`
- **说明**：无次级排序键时，若单访客存在同毫秒多条标记且恰好跨过第 1000 条分页点，理论上可能出现 1 条重复/跳过。因实务中同访客标记逐次操作产生且结果进 `Set`，影响极低；仅作记录，如确认 Qoder 支持链式双 `.order()` 可在后续加 `.order('post_id', { ascending: false })`。

### [低] D-1：`ComposeDrawer` 中 `searchMore` 未记忆化
- **位置**：`src/app/shell/ComposeDrawer.tsx:55-58`
- **说明**：`ComposeDrawer` 打开期间订阅 `useNow(open)` 每秒重渲染，此处每次渲染重建 `searchMore` 闭包（`AppRoot.tsx:344` 已用 `useMemo`）。当前 `PlacePickerBody` 未将其作为 `useEffect` 依赖，无功能副作用；建议顺手用 `useMemo` 包装，依赖 `[mode, visitorId, originCityName]` 与 `AppRoot.tsx` 保持一致。

---

## 复审（2026-11-22）

- **最终结论**：**可合并**
- **复审验证**：`pnpm typecheck`（通过）、`pnpm lint`（通过）、定向 Vitest 5 文件 123 条全过（`fake-site-db.test.ts` 32、`places.test.ts` 20、`site.api.places.test.ts` 7、`site.prod-500-hotfix.test.ts` 3、`site.places.test.ts` 61）。

### 逐项复核结果

| 编号 | 级别 | 复核位置 | 结果 | 说明 |
| --- | --- | --- | --- | --- |
| **A / B-1** | 中（阻塞项） | `sites/functions/routes.mjs:912-930, 1533`、`src/data/site.ts:126-144, 797-798` | **已关闭** | 双端均已实现白名单纵深清洗（`placeCity` / `sanitizePlaceCity`）：先拒收 `<= 0x1f` / `0x7f` 控制字符，再经 `normalizeLine` / `normalizePostText({ title })` 剥离不可见与双向控制字符并按码点截断 ≤20 字，最后严格校验 `/^[\p{L} ·-]+$/u` 且至少含 1 个文字字符 `/\p{L}/u`；坐标串（`121.473701,31.230416`、`31.23,121.47`）、纯数字、纯符号及控制字符均在客户端与服务端双层拦截并平稳降级为全国搜索。 |
| **C-1** | 低 | `tests/unit/places.test.ts:131-152`、`tests/unit/site.places.test.ts:440-461`、`tests/unit/site.api.places.test.ts:63-75` | **已关闭** | 已补齐 `createMemoryStore.searchPlaces` 同城优先排序且保留外城结果的单测，以及 `site.places` / `site.api.places` 坐标串与控制字符纵深清洗回归用例。 |
| **D-1** | 低 | `src/app/shell/ComposeDrawer.tsx:55-61` | **已关闭** | `searchMore` 已用 `useMemo(..., [mode, visitorId, originCityName])` 包装，与 `AppRoot.tsx:344` 对齐。 |
| **C-2** | 低 | `sites/functions/routes.mjs:525-526` | **已知接受** | 同毫秒跨千条分页边界为理论极低概率情形，结果写入 `Set`，不阻塞合并。 |

### 四维度终评
- **A. 位置隐私**：通过
- **B. 安全与构建产物**：通过（`sites/functions/index.ts:17` 仍为 `dev: false`，无密钥/高德域名泄露，`.claude/` 未动）
- **C. 契约与正确性**：通过
- **D. 性能与工程质量**：通过
