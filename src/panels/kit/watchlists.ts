// SPDX-License-Identifier: AGPL-3.0-only
import { plural, t } from '@lingui/core/macro'
import type { ActionResult } from './types'
import { copyAutoName, decodeListAutoName, type ListAutoName } from './watchlist-auto-name'
import { flagName, listAutoNameText, watchlistName } from './watchlist-name'

// 自选列表（照 OpenMarket Watchlist，2026-10-08 读自其用户指南）：跟账户走，所有工作区共用一份（#39 决定 2）；
// 面板只记自己显示哪个列表。每个账户最多 50 个列表、每个列表最多 250 个品种（OpenMarket 的上限）；
// 最后一个列表删不掉，所以账户里总有一个。排序按列表各自记住（照 OpenMarket），列的 id 由自选面板定，这里只存。
// 条目是带类型的对象：分组（#468）是另一种条目，存档格式不用改（#39 决定 1）。
// 分组照 TradingView 自选的「添加板块」（section，2026-10-26 读自其帮助文章 Mastering the TradingView watchlists）：
// 一个分组就是列表里的一条标题行，它下面到下一条标题行之前的品种都属于它；第一条标题行之前的品种不属于任何分组。
// 新加的品种照它落在列表最底下（也就是最后一个分组里），拖进别的分组整理。折叠也存在分组上，跟着列表走。
// 列表的任何修改都是一个 WatchlistAction：界面经 PanelHost、Agent 经 window.katana，都走控制器的同一个入口。

export const MAX_WATCHLISTS = 50
export const MAX_WATCHLIST_SYMBOLS = 250
export const MAX_WATCHLIST_NAME = 64
/** 每个列表最多几个分组（我们定的：TradingView 没写上限，50 个已经比一屏多得多）。 */
export const MAX_WATCHLIST_SECTIONS = 50
/** 品种代码的长度上限，跟面板换品种的校验一样。 */
/** 列表里一项品种（`代码.场所`）的最长字数。 */
export const MAX_REF = 32
/** 「已删除的品种」那张列表的 id。 */
export const DELETED_LIST_ID = 'w-deleted'
/**
 * 已删除的品种最多留几个，超了丢最早的。数字照 OpenTrader 的 DELETED_MAX（data/watchlist-store.ts，eee20f8，2026-11-11 读）；
 * TradingView 原版未登录看不到，待核对。
 */
export const MAX_DELETED_SYMBOLS = 100
/** 列表告警的幅度（日涨跌幅的绝对值，百分比）：大于 0、不超过 MAX_LIST_ALERT_PCT；默认值 5 照 OpenTrader 的 AddAlertDialog（eee20f8，2026-11-11 读），上限 100 是百分比的自然上限。 */
export const DEFAULT_LIST_ALERT_PCT = 5
export const MAX_LIST_ALERT_PCT = 100

export type WatchlistSection = {
  type: 'section'
  id: string
  name: string
  collapsed: boolean
  autoName?: ListAutoName
}
export type WatchlistItem = { type: 'symbol'; ref: string } | WatchlistSection
export type WatchlistSort = { column: string; descending: boolean }

/**
 * 旗标颜色（#703，照 TradingView 自选的 Flag symbol：右键给品种打一种颜色的旗，每种颜色自成一张列表；
 * 颜色集是七色，2026-10-26 读的帮助页「Mastering the TradingView watchlists」没写颜色：待核对）。一个品种同时只有一种旗。
 */
export const FLAG_COLORS = ['red', 'blue', 'green', 'orange', 'purple', 'cyan', 'pink'] as const
export type FlagColor = (typeof FLAG_COLORS)[number]
const isFlagColor = (value: unknown): value is FlagColor => FLAG_COLORS.includes(value as FlagColor)

/**
 * favorite：收藏的列表（照 TradingView 的 starred watchlists），切换列表时排在最前。
 * flag：这张是某种颜色的旗标列表（打旗时自动建，名字跟着颜色，不能改名）；每种颜色最多一张。
 */
/**
 * 列表告警（照 TradingView 列表名菜单的「Add alert on the list」；设置窗的内容原版要登录看不到，行为照 OpenTrader 的 list-alerts.ts）：
 * 列表里任一品种当日涨跌幅的绝对值到了 pct，就告警一次；每个品种每天一次，过了一天再来。
 * fired 是已经响过的「品种:日」，只留当天的（记下来是为了刷新页面后不再重复响）。
 */
export type ListAlert = { pct: number; paused?: true; fired?: string[] }

export type Watchlist = {
  id: string
  name: string
  items: WatchlistItem[]
  /** 最后一次点排序的是哪一列（只用来在表头、菜单上标出箭头）：排序是一次性的，列表里存的就是排完的顺序，之后行情再变也不重排。 */
  sort: WatchlistSort | null
  /** 第一次排序之前的品种先后（回到自定义顺序用）；没排过没有。 */
  customOrder?: string[]
  favorite?: true
  flag?: FlagColor
  /** 「已删除的品种」：从别的列表里去掉的品种汇到这一张（见 DELETED_LIST_ID）；不能改名、删、收藏、加品种，也没有分组。 */
  deleted?: true
  alert?: ListAlert
  /** 自动起的名字的标记（新建的「自选」「列表 N」、复制的「<原名> 副本」）：界面按当前语言显示，name 只是兜底。 */
  autoName?: ListAutoName
}

export type WatchlistAction =
  | { type: 'create'; name?: string }
  | { type: 'rename'; list: string; name: string }
  | { type: 'duplicate'; list: string }
  /** 清空：品种都去掉（分组留着，照 OpenMarket）。 */
  | { type: 'clear'; list: string }
  | { type: 'delete'; list: string }
  | { type: 'add'; list: string; symbols: string[] }
  | { type: 'remove'; list: string; symbols: string[] }
  | { type: 'move'; from: string; to: string; symbols: string[] }
  /** null：不排序，按加进来的顺序。 */
  /**
   * 排序一次定序（照 TradingView：Sort by 选一项，列表按那一刻的值排好、之后行情变了不重排；「Customized order」回到排序前的顺序）。
   * sort 不是 null 时 values 要给：每个品种这一列的值（数字或文字，没有的是 null，排在最后）——行情在界面这头，纯函数拿不到；组还是原来的组，只排组内。
   * sort 是 null：回到排序前的顺序（排序后加进来的品种放在各自分组的末尾）。
   */
  | {
      type: 'sort'
      list: string
      sort: WatchlistSort | null
      values?: Readonly<Record<string, number | string | null>>
    }
  /** 加分组：before 给了就插在这个品种上面（右键某一行「在上面加分组」），没给放在列表最底下。结果带新分组的 id。 */
  | { type: 'addSection'; list: string; name?: string; before?: string }
  | { type: 'renameSection'; list: string; section: string; name: string }
  /** 删分组：withSymbols 为 true 时连它下面的品种一起删（TradingView 的删法）；否则只删标题行，品种归到上一个分组。 */
  | { type: 'removeSection'; list: string; section: string; withSymbols?: boolean }
  | { type: 'collapseSection'; list: string; section: string; collapsed: boolean }
  /**
   * 拖动分组标题：标题行单独挪到 before（一个品种或另一个分组的标题）前面，不给就挪到最后。标题行下面原来的品种留在原处，
   * 所以标题行周围的品种换了分组（照 OpenTrader 的拖动：标题行单独挪，2026-11-11 读 watchlist/drag.ts）。
   */
  | { type: 'moveSection'; list: string; section: string; before?: { ref: string } | { section: string } }
  /**
   * 拖动品种：挪进 section 这个分组（null 是不属于任何分组的那一段，在列表最上面），插在 before 这个品种前面；
   * before 不给或不在那个分组里就放在分组末尾。几个品种按列表里原来的先后一起挪。
   */
  | { type: 'place'; list: string; symbols: string[]; section: string | null; before?: string }
  /** 收藏 / 取消收藏一个列表。 */
  | { type: 'favorite'; list: string; on: boolean }
  /** 给品种打旗（color 是 null 时摘旗）：先从所有旗标列表里摘掉，再加进这种颜色的列表（没有就建）。 */
  | { type: 'flag'; symbols: string[]; color: FlagColor | null }
  /** 设列表告警（改幅度会重新生效：清掉已响的记录）；pct 是 null 时删掉。 */
  | { type: 'listAlert'; list: string; pct: number | null }
  | { type: 'listAlertPause'; list: string; paused: boolean }
  /** 判定那一侧记下「品种:日」响过了（只给告警判定用，不是用户的修改）；day 之前的记录一并丢掉。 */
  | { type: 'listAlertFired'; list: string; keys: string[]; day: string }

/** 新账户有一个空列表。 */
export const DEFAULT_WATCHLISTS: readonly Watchlist[] = [
  // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 默认列表的名字写进存档（DEFAULT_WATCHLISTS 与读存档的兜底），不随界面语言变
  { id: 'w-default', name: '自选', autoName: { kind: 'default' }, items: [], sort: null },
]

/** 用户自己管的列表（不含「已删除的品种」）：加到哪个列表的菜单、个数上限、最后一个不能删都只数这些。 */
export const userLists = (lists: readonly Watchlist[]): Watchlist[] => lists.filter((list) => !list.deleted)

/** 面板记的列表 id 找不到（被删了、还没选过）时显示第一个。 */
export const resolveWatchlist = (lists: readonly Watchlist[], id: unknown): Watchlist =>
  lists.find((list) => list.id === id) ?? lists[0] ?? DEFAULT_WATCHLISTS[0]

export const watchlistSymbols = (list: Watchlist): string[] =>
  list.items.flatMap((item) => (item.type === 'symbol' ? [item.ref] : []))

export const watchlistSections = (list: Watchlist): WatchlistSection[] =>
  list.items.filter((item): item is WatchlistSection => item.type === 'section')

/** 列表按分组切开：第一段是不属于任何分组的品种（section 为 null，可能是空的），后面每个分组一段。 */
export type WatchlistGroup = { section: WatchlistSection | null; refs: string[] }
export function watchlistGroups(list: Watchlist): WatchlistGroup[] {
  const groups: WatchlistGroup[] = [{ section: null, refs: [] }]
  for (const item of list.items) {
    if (item.type === 'section') groups.push({ section: item, refs: [] })
    else groups[groups.length - 1].refs.push(item.ref)
  }
  return groups
}
/** 品种打着哪种旗；没打是 null。 */
export const flagOf = (lists: readonly Watchlist[], ref: string): FlagColor | null =>
  lists.find((list) => list.flag && watchlistSymbols(list).includes(ref))?.flag ?? null

/** 切换列表时的顺序：收藏的在前，其余照原来的顺序。 */
export const switcherOrder = (lists: readonly Watchlist[]): Watchlist[] => [
  ...lists.filter((list) => list.favorite),
  ...lists.filter((list) => !list.favorite),
]

const isText = (value: unknown, max: number): value is string =>
  typeof value === 'string' && value.trim().length > 0 && value.trim().length <= max

/** 读存档：不认识的条目、重复的品种、超出上限的部分丢掉；一个列表都没有时给默认的那一个。 */
export function decodeWatchlists(value: unknown): Watchlist[] {
  if (!Array.isArray(value)) return [...DEFAULT_WATCHLISTS]
  const out: Watchlist[] = []
  for (const entry of value as Partial<Watchlist>[]) {
    if (out.length >= MAX_WATCHLISTS) break
    if (
      !entry ||
      !isText(entry.id, 64) ||
      out.some((list) => list.id === entry.id) ||
      !isText(entry.name, MAX_WATCHLIST_NAME)
    )
      continue
    const deleted = entry.id === DELETED_LIST_ID
    const refs = new Set<string>()
    const sections = new Set<string>()
    const items: WatchlistItem[] = []
    for (const item of Array.isArray(entry.items) ? (entry.items as Record<string, unknown>[]) : []) {
      if (item?.type === 'section') {
        if (
          deleted ||
          !isText(item.id, 64) ||
          sections.has(item.id) ||
          !isText(item.name, MAX_WATCHLIST_NAME) ||
          sections.size >= MAX_WATCHLIST_SECTIONS
        )
          continue
        sections.add(item.id)
        const autoName = decodeListAutoName(item.autoName)
        items.push({
          type: 'section',
          id: item.id,
          name: item.name.trim(),
          collapsed: item.collapsed === true,
          ...(autoName ? { autoName } : {}),
        })
        continue
      }
      if (
        item?.type !== 'symbol' ||
        !isText(item.ref, MAX_REF) ||
        refs.has(item.ref) ||
        refs.size >= MAX_WATCHLIST_SYMBOLS
      )
        continue
      refs.add(item.ref)
      items.push({ type: 'symbol', ref: item.ref })
    }
    const sort =
      entry.sort && isText(entry.sort.column, 32) && typeof entry.sort.descending === 'boolean'
        ? { column: entry.sort.column, descending: entry.sort.descending }
        : null
    const rawAlert = entry.alert as Partial<ListAlert> | undefined
    const alert: ListAlert | null =
      !deleted && rawAlert && typeof rawAlert.pct === 'number' && rawAlert.pct > 0 && rawAlert.pct <= MAX_LIST_ALERT_PCT
        ? {
            pct: rawAlert.pct,
            ...(rawAlert.paused === true ? { paused: true as const } : {}),
            ...(Array.isArray(rawAlert.fired)
              ? { fired: rawAlert.fired.filter((key): key is string => isText(key, 64)).slice(-MAX_WATCHLIST_SYMBOLS) }
              : {}),
          }
        : null
    const customOrder =
      Array.isArray(entry.customOrder) && sort
        ? [...new Set((entry.customOrder as unknown[]).filter((ref): ref is string => isText(ref, MAX_REF)))]
        : null
    const flag =
      !deleted && isFlagColor(entry.flag) && !out.some((list) => list.flag === entry.flag) ? entry.flag : null
    const autoName = decodeListAutoName(entry.autoName)
    out.push({
      id: entry.id,
      name: entry.name.trim(),
      items,
      sort,
      ...(customOrder ? { customOrder } : {}),
      ...(entry.favorite === true && !deleted ? { favorite: true as const } : {}),
      ...(deleted ? { deleted: true as const } : {}),
      ...(alert ? { alert } : {}),
      ...(flag ? { flag } : {}),
      ...(autoName ? { autoName } : {}),
    })
  }
  return out.length ? out : [...DEFAULT_WATCHLISTS]
}

const ok = (message?: string, id?: string): ActionResult => ({
  ok: true,
  ...(message ? { message } : {}),
  ...(id ? { id } : {}),
})
const fail = (message: string): ActionResult => ({ ok: false, message })

export type WatchlistOutcome = { lists: Watchlist[]; result: ActionResult }

/** 没给名字的新列表叫「列表 N」、新分组叫「分组 N」：存标记，名字存创建时的文字当兜底。N 从个数加一起，
 * 和现有条目按「当前语言显示的名字」比，不按存的 name：切了语言，中文的「列表 3」显示成 List 3，新建不能再撞它。 */
function nextAuto(
  entries: readonly { name: string; autoName?: ListAutoName }[],
  make: (n: number) => ListAutoName,
): { name: string; autoName: ListAutoName } {
  const shown = new Set(entries.map((entry) => watchlistName(entry)))
  let n = entries.length + 1
  while (shown.has(listAutoNameText(make(n)))) n += 1
  return { name: listAutoNameText(make(n)), autoName: make(n) }
}

function checkName(raw: string): string | ActionResult {
  const name = raw.trim()
  if (!name) return fail(t`名字不能为空`)
  if (name.length > MAX_WATCHLIST_NAME) return fail(t`名字最多 ${MAX_WATCHLIST_NAME} 字`)
  return name
}

/** 拖动：把 symbols 挪进 section，插在 before 前面（不在那个分组里就放末尾）。没有要挪的或位置没变时返回原条目。 */
function placeSymbols(
  items: readonly WatchlistItem[],
  symbols: readonly string[],
  section: string | null,
  before: string | undefined,
): WatchlistItem[] {
  const moving = new Set(symbols)
  // 锚点自己也在拖的品种里（放回自己上半、多选放进选区里）：往后找第一个不拖的品种当锚点，遇到标题行就是放分组末尾，
  // 不然整批会被挪到分组末尾，原地放下也会打乱顺序。
  if (before !== undefined && moving.has(before)) {
    const from = items.findIndex((item) => item.type === 'symbol' && item.ref === before)
    const next = items.slice(from + 1).find((item) => item.type === 'section' || !moving.has(item.ref))
    before = next?.type === 'symbol' ? next.ref : undefined
  }
  const picked = items.filter((item) => item.type === 'symbol' && moving.has(item.ref))
  const rest = items.filter((item) => item.type !== 'symbol' || !moving.has(item.ref))
  // 目标分组在剩下的条目里从哪到哪：起点是标题行后面（null 是最前面），终点是下一条标题行。
  const start = section === null ? 0 : rest.findIndex((item) => item.type === 'section' && item.id === section) + 1
  let end = rest.findIndex((item, index) => index >= start && item.type === 'section')
  if (end < 0) end = rest.length
  const anchor =
    before === undefined
      ? -1
      : rest.findIndex((item, index) => index >= start && index < end && item.type === 'symbol' && item.ref === before)
  const at = anchor < 0 ? end : anchor
  return [...rest.slice(0, at), ...picked, ...rest.slice(at)]
}

/** 把分组标题行单独挪到 before 前面（不给或找不到放最后）；标题行不存在返回 null。 */
export function moveSectionItems(
  items: readonly WatchlistItem[],
  section: string,
  before?: { ref: string } | { section: string },
): WatchlistItem[] | null {
  const from = items.findIndex((item) => item.type === 'section' && item.id === section)
  if (from < 0) return null
  const header = items[from]
  const rest = items.filter((_, at) => at !== from)
  const at =
    before === undefined
      ? -1
      : rest.findIndex((item) =>
          'ref' in before
            ? item.type === 'symbol' && item.ref === before.ref
            : item.type === 'section' && item.id === before.section,
        )
  return at < 0 ? [...rest, header] : [...rest.slice(0, at), header, ...rest.slice(at)]
}

/** 每个分组（和分组之外的那一段）里的品种照 order 重排，分组标题的位置不动。 */
function sortGroups(items: readonly WatchlistItem[], order: (refs: string[]) => string[]): WatchlistItem[] {
  const out: WatchlistItem[] = []
  let run: string[] = []
  const flush = () => {
    out.push(...order(run).map((ref): WatchlistItem => ({ type: 'symbol', ref })))
    run = []
  }
  for (const item of items) {
    if (item.type === 'symbol') run.push(item.ref)
    else {
      flush()
      out.push(item)
    }
  }
  flush()
  return out
}

const sameItems = (a: readonly WatchlistItem[], b: readonly WatchlistItem[]) =>
  a.length === b.length && a.every((item, index) => item === b[index])

function cleanSymbols(symbols: readonly string[]): string[] | string {
  const out: string[] = []
  for (const symbol of symbols) {
    if (typeof symbol !== 'string' || !isText(symbol, MAX_REF)) return t`品种代码长度 1–32`
    if (!out.includes(symbol.trim())) out.push(symbol.trim())
  }
  return out
}

/** 加品种：已经在的跳过；放不下的不加，结果里说明。 */
function addTo(list: Watchlist, symbols: readonly string[]): { list: Watchlist; added: number; skipped: number } {
  const present = new Set(watchlistSymbols(list))
  const fresh = symbols.filter((symbol) => !present.has(symbol))
  const room = Math.max(0, MAX_WATCHLIST_SYMBOLS - present.size)
  const taken = fresh.slice(0, room)
  return {
    list: taken.length
      ? { ...list, items: [...list.items, ...taken.map((ref): WatchlistItem => ({ type: 'symbol', ref }))] }
      : list,
    added: taken.length,
    skipped: fresh.length - taken.length,
  }
}

/**
 * 一个品种同时只有一种旗：品种进了某张旗标列表（打旗、加进去、挪进去、复制进去），就从别的旗标列表里摘掉。
 * 不是旗标列表的不管。没摘到什么时原样返回。
 */
function unflagElsewhere(lists: Watchlist[], keep: string, symbols: readonly string[]): Watchlist[] {
  const drop = new Set(symbols)
  let changed = false
  const next = lists.map((list) => {
    if (!list.flag || list.id === keep) return list
    const items = list.items.filter((item) => item.type !== 'symbol' || !drop.has(item.ref))
    if (items.length === list.items.length) return list
    changed = true
    return { ...list, items }
  })
  return changed ? next : lists
}

const NOT_FOR_DELETED = new Set<WatchlistAction['type']>([
  'rename',
  'delete',
  'duplicate',
  'add',
  'addSection',
  'renameSection',
  'removeSection',
  'collapseSection',
  'moveSection',
  'place',
  'favorite',
  'listAlert',
  'listAlertPause',
])

/** 这次修改把哪些品种从哪张列表里去掉了（去掉、清空、删分组连品种、删整张列表）；从「已删除的品种」里去掉的不算（去了就没了）。 */
function removedSymbols(before: readonly Watchlist[], after: readonly Watchlist[], action: WatchlistAction): string[] {
  if (
    action.type !== 'remove' &&
    action.type !== 'clear' &&
    action.type !== 'delete' &&
    !(action.type === 'removeSection' && action.withSymbols)
  )
    return []
  const was = before.find((list) => list.id === action.list)
  if (!was || was.deleted) return []
  const now = new Set(watchlistSymbols(after.find((list) => list.id === action.list) ?? { ...was, items: [] }))
  return watchlistSymbols(was).filter((ref) => !now.has(ref))
}

/** 去掉的品种汇进「已删除的品种」：第一次去掉时建，新的排在后面，已经在的挪到后面，只留最近的 MAX_DELETED_SYMBOLS 个。 */
function keepDeleted(lists: Watchlist[], gone: readonly string[], newId: () => string): Watchlist[] {
  const found = lists.find((list) => list.deleted)
  const kept = found ? watchlistSymbols(found).filter((ref) => !gone.includes(ref)) : []
  const items = [...kept, ...gone].slice(-MAX_DELETED_SYMBOLS).map((ref): WatchlistItem => ({ type: 'symbol', ref }))
  if (found) return lists.map((list) => (list === found ? { ...found, items } : list))
  // 建的时候 id 固定，newId 只用来保证没人占着这个 id（占着就换一个，那张当普通列表）。
  const id = lists.some((list) => list.id === DELETED_LIST_ID) ? newId() : DELETED_LIST_ID
  return [
    ...lists,
    {
      id,
      name: listAutoNameText({ kind: 'deleted' }),
      autoName: { kind: 'deleted' },
      items,
      sort: null,
      deleted: true,
    },
  ]
}

/** 列表的一次修改。lists 不变时原样返回（调用方据此判断要不要存）。newId 给新建、复制出来的列表。 */
export function applyWatchlistAction(
  lists: readonly Watchlist[],
  action: WatchlistAction,
  newId: () => string,
): WatchlistOutcome {
  const outcome = applyInner(lists, action, newId)
  if (!outcome.result.ok || outcome.lists === lists) return outcome
  const gone = removedSymbols(lists, outcome.lists, action)
  return gone.length ? { ...outcome, lists: keepDeleted(outcome.lists, gone, newId) } : outcome
}

function applyInner(lists: readonly Watchlist[], action: WatchlistAction, newId: () => string): WatchlistOutcome {
  const same = (result: ActionResult): WatchlistOutcome => ({ lists: lists as Watchlist[], result })
  const replace = (id: string, next: Watchlist, result: ActionResult = ok()): WatchlistOutcome => ({
    lists: lists.map((list) => (list.id === id ? next : list)),
    result,
  })
  const find = (id: string) => lists.find((list) => list.id === id)
  if (NOT_FOR_DELETED.has(action.type) && 'list' in action && find(action.list)?.deleted)
    return same(fail(t`「已删除的品种」只能去掉品种`))
  if (action.type === 'move' && find(action.to)?.deleted) return same(fail(t`「已删除的品种」只能去掉品种`))

  switch (action.type) {
    case 'create': {
      if (userLists(lists).length >= MAX_WATCHLISTS)
        return same(fail(t`${plural(MAX_WATCHLISTS, { other: '最多 # 个列表' })}`))
      const given = action.name?.trim()
      const named: { name: string; autoName?: ListAutoName } = given
        ? { name: given }
        : nextAuto(lists, (n) => ({ kind: 'list', n }))
      if (named.name.length > MAX_WATCHLIST_NAME) return same(fail(t`名字最多 ${MAX_WATCHLIST_NAME} 字`))
      const id = newId()
      const list: Watchlist = {
        id,
        name: named.name,
        ...(named.autoName ? { autoName: named.autoName } : {}),
        items: [],
        sort: null,
      }
      return { lists: [...lists, list], result: ok(t`已新建「${watchlistName(list)}」`, id) }
    }
    case 'rename': {
      const list = find(action.list)
      if (!list) return same(fail(t`列表不存在`))
      if (list.flag) return same(fail(t`旗标列表的名字跟着颜色，不能改`))
      const name = checkName(action.name)
      if (typeof name !== 'string') return same(name)
      if (!list.autoName && name === list.name) return same(ok())
      const { autoName: _auto, ...rest } = list
      return replace(list.id, { ...rest, name })
    }
    case 'duplicate': {
      const index = lists.findIndex((list) => list.id === action.list)
      if (index < 0) return same(fail(t`列表不存在`))
      if (userLists(lists).length >= MAX_WATCHLISTS)
        return same(fail(t`${plural(MAX_WATCHLISTS, { other: '最多 # 个列表' })}`))
      const source = lists[index]
      const id = newId()
      const auto = copyAutoName(source)
      const name = (
        auto ? listAutoNameText(auto) : t({ message: `${watchlistName(source)} 副本`, context: 'newdata' })
      ).slice(0, MAX_WATCHLIST_NAME)
      const { flag: _flag, favorite: _favorite, autoName: _auto, alert: _alert, ...rest } = source
      const copy: Watchlist = {
        ...rest,
        id,
        name,
        ...(auto ? { autoName: auto } : {}),
        items: source.items.map((item) => ({ ...item })),
        sort: source.sort && { ...source.sort },
      }
      return {
        lists: [...lists.slice(0, index + 1), copy, ...lists.slice(index + 1)],
        result: ok(t`已复制为「${name}」`, id),
      }
    }
    case 'clear': {
      const list = find(action.list)
      if (!list) return same(fail(t`列表不存在`))
      const items = list.items.filter((item) => item.type !== 'symbol')
      return items.length === list.items.length ? same(ok()) : replace(list.id, { ...list, items })
    }
    case 'delete': {
      if (!find(action.list)) return same(fail(t`列表不存在`))
      if (userLists(lists).length === 1) return same(fail(t`最后一个列表不能删`))
      return { lists: lists.filter((list) => list.id !== action.list), result: ok() }
    }
    case 'add': {
      const list = find(action.list)
      if (!list) return same(fail(t`列表不存在`))
      const symbols = cleanSymbols(action.symbols)
      if (typeof symbols === 'string') return same(fail(symbols))
      const { list: next, added, skipped } = addTo(list, symbols)
      // 只摘真进了这张旗标列表的：列表满了没加进去的，原来的旗留着
      const kept = new Set(watchlistSymbols(next))
      const flagged = (outcome: WatchlistOutcome): WatchlistOutcome =>
        list.flag
          ? {
              ...outcome,
              lists: unflagElsewhere(
                outcome.lists,
                list.id,
                symbols.filter((symbol) => kept.has(symbol)),
              ),
            }
          : outcome
      if (skipped > 0)
        return added
          ? flagged(
              replace(
                list.id,
                next,
                ok(t`列表满了（${plural(MAX_WATCHLIST_SYMBOLS, { other: '最多 # 个' })}），${skipped} 个没加进去`),
              ),
            )
          : same(fail(t`列表满了（${plural(MAX_WATCHLIST_SYMBOLS, { other: '最多 # 个' })}）`))
      return added ? flagged(replace(list.id, next)) : same(ok(t`已经在列表里`))
    }
    case 'remove': {
      const list = find(action.list)
      if (!list) return same(fail(t`列表不存在`))
      const drop = new Set(action.symbols)
      const items = list.items.filter((item) => item.type !== 'symbol' || !drop.has(item.ref))
      return items.length === list.items.length ? same(ok()) : replace(list.id, { ...list, items })
    }
    case 'move': {
      const from = find(action.from)
      const to = find(action.to)
      if (!from || !to) return same(fail(t`列表不存在`))
      if (from.id === to.id) return same(fail(t`源列表和目标列表是同一个`))
      const symbols = cleanSymbols(action.symbols)
      if (typeof symbols === 'string') return same(fail(symbols))
      const moving = symbols.filter((symbol) => watchlistSymbols(from).includes(symbol))
      const { list: target, skipped } = addTo(to, moving)
      // 放不下就一个都不挪，免得一半在源、一半在目标。
      if (skipped > 0)
        return same(fail(t`「${watchlistName(to)}」放不下（${plural(MAX_WATCHLIST_SYMBOLS, { other: '最多 # 个' })}）`))
      const drop = new Set(moving)
      const source = { ...from, items: from.items.filter((item) => item.type !== 'symbol' || !drop.has(item.ref)) }
      if (!moving.length) return same(ok())
      const moved = lists.map((list) => (list.id === from.id ? source : list.id === to.id ? target : list))
      return { lists: to.flag ? unflagElsewhere(moved, to.id, moving) : moved, result: ok() }
    }
    case 'sort': {
      const list = find(action.list)
      if (!list) return same(fail(t`列表不存在`))
      if (action.sort === null) {
        if (list.sort === null) return same(ok())
        const { customOrder, sort: _sort, ...rest } = list
        const order = new Map((customOrder ?? []).map((ref, index) => [ref, index]))
        const items = sortGroups(list.items, (refs) =>
          [...refs]
            .map((ref, index) => ({ ref, index, rank: order.get(ref) ?? Infinity }))
            .sort((a, b) => (a.rank === b.rank ? a.index - b.index : a.rank - b.rank))
            .map((entry) => entry.ref),
        )
        return replace(list.id, { ...rest, sort: null, items })
      }
      if (!isText(action.sort.column, 32)) return same(fail(t`排序的列不合法`))
      const values = action.values
      if (!values) return same(fail(t`排序要带上各品种这一列的值`))
      const sign = action.sort.descending === true ? -1 : 1
      const items = sortGroups(list.items, (refs) =>
        refs
          .map((ref, index) => ({ ref, index, value: values[ref] ?? null }))
          .sort((a, b) => {
            if (a.value === null || b.value === null)
              return a.value === b.value ? a.index - b.index : a.value === null ? 1 : -1
            const order =
              typeof a.value === 'string' ? a.value.localeCompare(String(b.value)) : a.value - (b.value as number)
            return order === 0 ? a.index - b.index : order * sign
          })
          .map((entry) => entry.ref),
      )
      return replace(list.id, {
        ...list,
        sort: { column: action.sort.column, descending: action.sort.descending === true },
        customOrder: list.sort ? list.customOrder : watchlistSymbols(list),
        items,
      })
    }
    case 'addSection': {
      const list = find(action.list)
      if (!list) return same(fail(t`列表不存在`))
      const sections = watchlistSections(list)
      if (sections.length >= MAX_WATCHLIST_SECTIONS)
        return same(fail(t`${plural(MAX_WATCHLIST_SECTIONS, { other: '一个列表最多 # 个分组' })}`))
      let named: { name: string; autoName?: ListAutoName }
      if (action.name === undefined || !action.name.trim()) {
        named = nextAuto(sections, (n) => ({ kind: 'group', n }))
      } else {
        const name = checkName(action.name)
        if (typeof name !== 'string') return same(name)
        named = { name }
      }
      let id = newId()
      while (sections.some((section) => section.id === id)) id = newId()
      const header: WatchlistSection = { type: 'section', id, ...named, collapsed: false }
      const at =
        action.before === undefined
          ? -1
          : list.items.findIndex((item) => item.type === 'symbol' && item.ref === action.before)
      if (action.before !== undefined && at < 0) return same(fail(t`品种不在列表里`))
      const items = at < 0 ? [...list.items, header] : [...list.items.slice(0, at), header, ...list.items.slice(at)]
      return replace(list.id, { ...list, items }, ok(t`已加分组「${watchlistName(header)}」`, id))
    }
    case 'renameSection':
    case 'removeSection':
    case 'collapseSection': {
      const list = find(action.list)
      if (!list) return same(fail(t`列表不存在`))
      const index = list.items.findIndex((item) => item.type === 'section' && item.id === action.section)
      if (index < 0) return same(fail(t`分组不存在`))
      const section = list.items[index] as WatchlistSection
      const swap = (next: WatchlistSection) =>
        replace(list.id, { ...list, items: list.items.map((item, at) => (at === index ? next : item)) })
      if (action.type === 'renameSection') {
        const name = checkName(action.name)
        if (typeof name !== 'string') return same(name)
        if (!section.autoName && name === section.name) return same(ok())
        const { autoName: _auto, ...rest } = section
        return swap({ ...rest, name })
      }
      if (action.type === 'collapseSection')
        return section.collapsed === action.collapsed ? same(ok()) : swap({ ...section, collapsed: action.collapsed })
      let end = list.items.findIndex((item, at) => at > index && item.type === 'section')
      if (end < 0) end = list.items.length
      const items = action.withSymbols
        ? [...list.items.slice(0, index), ...list.items.slice(end)]
        : list.items.filter((_, at) => at !== index)
      return replace(list.id, { ...list, items })
    }
    case 'moveSection': {
      const list = find(action.list)
      if (!list) return same(fail(t`列表不存在`))
      const items = moveSectionItems(list.items, action.section, action.before)
      if (items === null) return same(fail(t`分组不存在`))
      if (sameItems(items, list.items)) return same(ok())
      return replace(list.id, { ...list, items })
    }
    case 'place': {
      const list = find(action.list)
      if (!list) return same(fail(t`列表不存在`))
      if (action.section !== null && !watchlistSections(list).some((section) => section.id === action.section))
        return same(fail(t`分组不存在`))
      const symbols = cleanSymbols(action.symbols)
      if (typeof symbols === 'string') return same(fail(symbols))
      const items = placeSymbols(list.items, symbols, action.section, action.before)
      if (sameItems(items, list.items)) return same(ok())
      // 手动挪过以后顺序就是自定义的了：排序的箭头摘掉，排序前的顺序也不再有意义。
      const { customOrder: _custom, ...unsorted } = list
      return replace(list.id, { ...unsorted, sort: null, items })
    }
    case 'favorite': {
      const list = find(action.list)
      if (!list) return same(fail(t`列表不存在`))
      if (action.on === (list.favorite === true)) return same(ok())
      const { favorite: _old, ...rest } = list
      return replace(list.id, action.on ? { ...rest, favorite: true } : rest)
    }
    case 'listAlert': {
      const list = find(action.list)
      if (!list) return same(fail(t`列表不存在`))
      if (action.pct === null) {
        if (!list.alert) return same(ok())
        const { alert: _alert, ...rest } = list
        return replace(list.id, rest)
      }
      if (!Number.isFinite(action.pct) || action.pct <= 0 || action.pct > MAX_LIST_ALERT_PCT)
        return same(fail(t`幅度要大于 0、不超过 ${MAX_LIST_ALERT_PCT}`))
      // 改幅度、重新设都当新的一条：生效，已响的记录清掉
      return replace(list.id, { ...list, alert: { pct: action.pct } })
    }
    case 'listAlertPause': {
      const list = find(action.list)
      if (!list) return same(fail(t`列表不存在`))
      if (!list.alert) return same(fail(t`这个列表没有告警`))
      if ((list.alert.paused === true) === action.paused) return same(ok())
      const { paused: _paused, ...rest } = list.alert
      return replace(list.id, { ...list, alert: action.paused ? { ...rest, paused: true } : rest })
    }
    case 'listAlertFired': {
      const list = find(action.list)
      if (!list?.alert) return same(ok())
      const keep = (list.alert.fired ?? []).filter((key) => key.endsWith(`:${action.day}`))
      const fired = [...new Set([...keep, ...action.keys])].slice(-MAX_WATCHLIST_SYMBOLS)
      if (fired.length === (list.alert.fired ?? []).length && fired.every((key, at) => key === list.alert!.fired![at]))
        return same(ok())
      return replace(list.id, { ...list, alert: { ...list.alert, fired } })
    }
    case 'flag': {
      const symbols = cleanSymbols(action.symbols)
      if (typeof symbols === 'string') return same(fail(symbols))
      if (action.color !== null && !isFlagColor(action.color)) return same(fail(t`不认识的旗标颜色`))
      let next = unflagElsewhere(lists as Watchlist[], '', symbols)
      const color = action.color
      if (color === null) return { lists: next, result: ok() }
      let target = next.find((list) => list.flag === color)
      if (!target) {
        if (next.length >= MAX_WATCHLISTS)
          return same(fail(t`${plural(MAX_WATCHLISTS, { other: '最多 # 个列表' })}，建不了「${flagName(color)}」`))
        target = {
          id: newId(),
          name: flagName(color),
          autoName: { kind: 'flag', color },
          items: [],
          sort: null,
          flag: color,
        }
        next = [...next, target]
      }
      const { list: flagged, skipped } = addTo(target, symbols)
      if (skipped > 0)
        return same(
          fail(t`「${watchlistName(target)}」满了（${plural(MAX_WATCHLIST_SYMBOLS, { other: '最多 # 个' })}）`),
        )
      return { lists: next.map((list) => (list.id === flagged.id ? flagged : list)), result: ok(undefined, flagged.id) }
    }
  }
}

/** 品种搜索里点一下（照 OpenMarket 的勾选）：不在列表里就加，在就去掉。done 是成功时说的话。 */
export function toggleSymbol(list: Watchlist, ref: string): { action: WatchlistAction; done: string } {
  return watchlistSymbols(list).includes(ref)
    ? { action: { type: 'remove', list: list.id, symbols: [ref] }, done: t`已从「${watchlistName(list)}」去掉 ${ref}` }
    : { action: { type: 'add', list: list.id, symbols: [ref] }, done: t`已加进「${watchlistName(list)}」：${ref}` }
}
