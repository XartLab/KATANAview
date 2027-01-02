// SPDX-License-Identifier: AGPL-3.0-only
import { parseFormulaRef } from '@katanaview/market/formula'
import { plural, t } from '@lingui/core/macro'
import type { ActionResult } from '../types'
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
/** 行上所属列表的色点最多画几个，再多写 +N（待定：3 是一行 14px 的格里放得下又不成一串彩条的数，没有出处）。 */
export const MAX_LIST_DOTS = 3

export type WatchlistSection = {
  type: 'section'
  id: string
  name: string
  collapsed: boolean
  autoName?: ListAutoName
}
/**
 * addedAt / addedPrice：加进这张列表的时刻（毫秒）与加入后收到的第一笔实时行情的现价（#2168，TSP 的「加入日期、加入以来涨幅」）。
 * 旧条目没有这两个字段，显示「—」，不补；加入时没有实时行情（没连接）的只有 addedAt。
 */
export type WatchlistSymbol = { type: 'symbol'; ref: string; addedAt?: number; addedPrice?: number }
export type WatchlistItem = WatchlistSymbol | WatchlistSection
export type WatchlistSort = { column: string; descending: boolean }

/**
 * 旗标颜色（#703，照 TradingView 自选的 Flag symbol：右键给品种打一种颜色的旗，每种颜色自成一张列表；
 * 颜色集是七色，2026-10-26 读的帮助页「Mastering the TradingView watchlists」没写颜色：待核对）。一个品种同时只有一种旗。
 */
export const FLAG_COLORS = ['red', 'blue', 'green', 'orange', 'purple', 'cyan', 'pink'] as const
export type FlagColor = (typeof FLAG_COLORS)[number]
const isFlagColor = (value: unknown): value is FlagColor => FLAG_COLORS.includes(value as FlagColor)

/**
 * 列表颜色（W12，TSP 的分组颜色：`frontend/src/lib/watchlist-group-colors.ts`，MIT，2026-12-04 读）：TSP 是 12 种 Tailwind 色，
 * 我们用旗标同一套七色（token 里的分类色，CVD 下相邻可分），一个界面里不多一套颜色语义。旗标列表的颜色就是它的旗，不另设。
 */
export type ListColor = FlagColor

/** 列表显示用的颜色：旗标列表是旗的颜色，其余是设的颜色，没设是 null。 */
export const listColor = (list: Pick<Watchlist, 'flag' | 'color'>): ListColor | null => list.flag ?? list.color ?? null

/**
 * favorite：收藏的列表（照 TradingView 的 starred watchlists），切换列表时排在最前。
 * flag：这张是某种颜色的旗标列表（打旗时自动建，名字跟着颜色，不能改名）；每种颜色最多一张。
 */
export type Watchlist = {
  id: string
  name: string
  items: WatchlistItem[]
  sort: WatchlistSort | null
  favorite?: true
  flag?: FlagColor
  /** 列表颜色（W12）；旗标列表不存这个（颜色就是旗）。 */
  color?: ListColor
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
  | { type: 'sort'; list: string; sort: WatchlistSort | null }
  /** 加分组：before 给了就插在这个品种上面（右键某一行「在上面加分组」），没给放在列表最底下。结果带新分组的 id。 */
  | { type: 'addSection'; list: string; name?: string; before?: string }
  | { type: 'renameSection'; list: string; section: string; name: string }
  /** 删分组：withSymbols 为 true 时连它下面的品种一起删（TradingView 的删法）；否则只删标题行，品种归到上一个分组。 */
  | { type: 'removeSection'; list: string; section: string; withSymbols?: boolean }
  | { type: 'collapseSection'; list: string; section: string; collapsed: boolean }
  /**
   * 拖动品种：挪进 section 这个分组（null 是不属于任何分组的那一段，在列表最上面），插在 before 这个品种前面；
   * before 不给或不在那个分组里就放在分组末尾。几个品种按列表里原来的先后一起挪。
   */
  | { type: 'place'; list: string; symbols: string[]; section: string | null; before?: string }
  /** 收藏 / 取消收藏一个列表。 */
  | { type: 'favorite'; list: string; on: boolean }
  /** 给品种打旗（color 是 null 时摘旗）：先从所有旗标列表里摘掉，再加进这种颜色的列表（没有就建）。 */
  | { type: 'flag'; symbols: string[]; color: FlagColor | null }
  /**
   * 整张放进来（导入与备份，#2925）：同 id 的换掉，没有就加在最后。过一遍读存档的校验（decodeWatchlists），
   * 跟别的列表撞了旗色的去掉旗（一种颜色只有一张旗标列表）。
   */
  | { type: 'put'; list: Watchlist }
  /** 设列表颜色（W12）；null 去掉颜色。旗标列表的颜色跟着旗，不能设。 */
  | { type: 'color'; list: string; color: ListColor | null }

/** 新账户有一个空列表。 */
export const DEFAULT_WATCHLISTS: readonly Watchlist[] = [
  // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 默认列表的名字写进存档（DEFAULT_WATCHLISTS 与读存档的兜底），不随界面语言变
  { id: 'w-default', name: '自选', autoName: { kind: 'default' }, items: [], sort: null },
]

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
    const refs = new Set<string>()
    const sections = new Set<string>()
    const items: WatchlistItem[] = []
    for (const item of Array.isArray(entry.items) ? (entry.items as Record<string, unknown>[]) : []) {
      if (item?.type === 'section') {
        if (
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
      const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)
      items.push({
        type: 'symbol',
        ref: item.ref,
        ...(finite(item.addedAt) && item.addedAt > 0 ? { addedAt: item.addedAt } : {}),
        ...(finite(item.addedPrice) && item.addedPrice > 0 ? { addedPrice: item.addedPrice } : {}),
      })
    }
    const sort =
      entry.sort && isText(entry.sort.column, 32) && typeof entry.sort.descending === 'boolean'
        ? { column: entry.sort.column, descending: entry.sort.descending }
        : null
    const flag = isFlagColor(entry.flag) && !out.some((list) => list.flag === entry.flag) ? entry.flag : null
    const autoName = decodeListAutoName(entry.autoName)
    // 虚拟视图的标记（全部、未分组）只在内存里，存档里有也不认
    const stored = autoName && autoName.kind !== 'all' && autoName.kind !== 'ungrouped' ? autoName : undefined
    const color = !flag && isFlagColor(entry.color) ? entry.color : null
    out.push({
      id: entry.id,
      name: entry.name.trim(),
      items,
      sort,
      ...(entry.favorite === true ? { favorite: true as const } : {}),
      ...(flag ? { flag } : {}),
      ...(color ? { color } : {}),
      ...(stored ? { autoName: stored } : {}),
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

const sameItems = (a: readonly WatchlistItem[], b: readonly WatchlistItem[]) =>
  a.length === b.length && a.every((item, index) => item === b[index])

function cleanSymbols(symbols: readonly string[]): string[] | string {
  const out: string[] = []
  for (const symbol of symbols) {
    if (typeof symbol === 'string' && parseFormulaRef(symbol)) return t`公式品种不能加进自选`
    if (typeof symbol !== 'string' || !isText(symbol, MAX_REF)) return t`品种代码长度 1–32`
    if (!out.includes(symbol.trim())) out.push(symbol.trim())
  }
  return out
}

/** 加品种时盖的戳：此刻（store 给，纯函数里不读时钟）。加入价要等实时行情，到了由 stampAddedPrices 补上。 */
export type AddStamp = { at: number }

/** 挪到别的列表的品种带着原来的加入时间与价；新加的盖这一刻的戳。 */
function symbolItem(ref: string, stamp?: AddStamp, carry?: ReadonlyMap<string, WatchlistSymbol>): WatchlistSymbol {
  const old = carry?.get(ref)
  if (old) return { ...old }
  return { type: 'symbol', ref, ...(stamp ? { addedAt: stamp.at } : {}) }
}

/** at 这一刻新加、还在等加入价的品种（每个只列一次）。 */
export const awaitingAddedPrice = (lists: readonly Watchlist[], at: number): string[] => [
  ...new Set(
    lists.flatMap((list) =>
      list.items.flatMap((item) =>
        item.type === 'symbol' && item.addedAt === at && item.addedPrice === undefined ? [item.ref] : [],
      ),
    ),
  ),
]

/**
 * 补加入价（#2168）：at 这一刻新加、还没有加入价的条目写上 prices 里的价（实时行情到了才知道）。
 * 之后删掉、重新加过（加入时间不是 at 了）的不补；没有可补的返回原数组。
 */
export function stampAddedPrices(
  lists: readonly Watchlist[],
  at: number,
  prices: ReadonlyMap<string, number>,
): Watchlist[] {
  let changed = false
  const next = lists.map((list) => {
    let touched = false
    const items = list.items.map((item): WatchlistItem => {
      if (item.type !== 'symbol' || item.addedAt !== at || item.addedPrice !== undefined) return item
      const price = prices.get(item.ref)
      if (price === undefined || !(price > 0)) return item
      touched = true
      return { ...item, addedPrice: price }
    })
    if (!touched) return list
    changed = true
    return { ...list, items }
  })
  return changed ? next : (lists as Watchlist[])
}

/** 加品种：已经在的跳过；放不下的不加，结果里说明。 */
function addTo(
  list: Watchlist,
  symbols: readonly string[],
  stamp?: AddStamp,
  carry?: ReadonlyMap<string, WatchlistSymbol>,
): { list: Watchlist; added: number; skipped: number } {
  const present = new Set(watchlistSymbols(list))
  const fresh = symbols.filter((symbol) => !present.has(symbol))
  const room = Math.max(0, MAX_WATCHLIST_SYMBOLS - present.size)
  const taken = fresh.slice(0, room)
  return {
    list: taken.length
      ? { ...list, items: [...list.items, ...taken.map((ref): WatchlistItem => symbolItem(ref, stamp, carry))] }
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

/** 列表的一次修改。lists 不变时原样返回（调用方据此判断要不要存）。newId 给新建、复制出来的列表。 */
export function applyWatchlistAction(
  lists: readonly Watchlist[],
  action: WatchlistAction,
  newId: () => string,
  stamp?: AddStamp,
): WatchlistOutcome {
  const same = (result: ActionResult): WatchlistOutcome => ({ lists: lists as Watchlist[], result })
  const replace = (id: string, next: Watchlist, result: ActionResult = ok()): WatchlistOutcome => ({
    lists: lists.map((list) => (list.id === id ? next : list)),
    result,
  })
  const find = (id: string) => lists.find((list) => list.id === id)

  switch (action.type) {
    case 'create': {
      if (lists.length >= MAX_WATCHLISTS) return same(fail(t`${plural(MAX_WATCHLISTS, { other: '最多 # 个列表' })}`))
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
      if (lists.length >= MAX_WATCHLISTS) return same(fail(t`${plural(MAX_WATCHLISTS, { other: '最多 # 个列表' })}`))
      const source = lists[index]
      const id = newId()
      const auto = copyAutoName(source)
      const name = (
        auto ? listAutoNameText(auto) : t({ message: `${watchlistName(source)} 副本`, context: 'newdata' })
      ).slice(0, MAX_WATCHLIST_NAME)
      const { flag: _flag, favorite: _favorite, autoName: _auto, ...rest } = source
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
      if (lists.length === 1) return same(fail(t`最后一个列表不能删`))
      return { lists: lists.filter((list) => list.id !== action.list), result: ok() }
    }
    case 'put': {
      const decoded = decodeWatchlists([action.list])
      const list = decoded.length === 1 && decoded[0].id === action.list.id ? decoded[0] : null
      if (!list) return same(fail(t`列表的内容读不出`))
      const flagTaken = list.flag && lists.some((other) => other.id !== list.id && other.flag === list.flag)
      const { flag: _flag, ...unflagged } = list
      const next = flagTaken ? unflagged : list
      if (find(list.id)) return replace(list.id, next, ok(undefined, list.id))
      if (lists.length >= MAX_WATCHLISTS) return same(fail(t`${plural(MAX_WATCHLISTS, { other: '最多 # 个列表' })}`))
      return { lists: [...lists, next], result: ok(undefined, list.id) }
    }
    case 'add': {
      const list = find(action.list)
      if (!list) return same(fail(t`列表不存在`))
      const symbols = cleanSymbols(action.symbols)
      if (typeof symbols === 'string') return same(fail(symbols))
      const { list: next, added, skipped } = addTo(list, symbols, stamp)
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
      // 「全部」「未分组」里移除：从所有列表里去掉（W12）
      if (isVirtualView(action.list)) {
        const drop = new Set(action.symbols)
        let touched = 0
        const next = lists.map((list) => {
          const items = list.items.filter((item) => item.type !== 'symbol' || !drop.has(item.ref))
          if (items.length === list.items.length) return list
          touched++
          return { ...list, items }
        })
        return touched ? { lists: next, result: ok(t`已从 ${plural(touched, { other: '# 个列表' })}去掉`) } : same(ok())
      }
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
      const carried = new Map(
        from.items.flatMap((item) =>
          item.type === 'symbol' && moving.includes(item.ref) ? [[item.ref, item] as const] : [],
        ),
      )
      const { list: target, skipped } = addTo(to, moving, stamp, carried)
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
      const sort =
        action.sort && isText(action.sort.column, 32)
          ? { column: action.sort.column, descending: action.sort.descending === true }
          : null
      if (action.sort && !sort) return same(fail(t`排序的列不合法`))
      const unchanged =
        sort === null
          ? list.sort === null
          : list.sort?.column === sort.column && list.sort.descending === sort.descending
      return unchanged ? same(ok()) : replace(list.id, { ...list, sort })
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
    case 'place': {
      const list = find(action.list)
      if (!list) return same(fail(t`列表不存在`))
      if (action.section !== null && !watchlistSections(list).some((section) => section.id === action.section))
        return same(fail(t`分组不存在`))
      const symbols = cleanSymbols(action.symbols)
      if (typeof symbols === 'string') return same(fail(symbols))
      const items = placeSymbols(list.items, symbols, action.section, action.before)
      return sameItems(items, list.items) ? same(ok()) : replace(list.id, { ...list, items })
    }
    case 'favorite': {
      const list = find(action.list)
      if (!list) return same(fail(t`列表不存在`))
      if (action.on === (list.favorite === true)) return same(ok())
      const { favorite: _old, ...rest } = list
      return replace(list.id, action.on ? { ...rest, favorite: true } : rest)
    }
    case 'color': {
      const list = find(action.list)
      if (!list) return same(fail(t`列表不存在`))
      if (list.flag) return same(fail(t`旗标列表的颜色跟着旗，不能改`))
      if (action.color !== null && !isFlagColor(action.color)) return same(fail(t`不认识的颜色`))
      if ((list.color ?? null) === action.color) return same(ok())
      const { color: _old, ...rest } = list
      return replace(list.id, action.color ? { ...rest, color: action.color } : rest)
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
      const { list: flagged, skipped } = addTo(target, symbols, stamp)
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

/**
 * 自选面板的两个虚拟视图（W12，照 TSP `frontend/src/components/WatchlistGroups.tsx` 的「全部」「未分组」页签，MIT，2026-12-04 读）。
 * TSP 的「分组」是我们的「列表」（一个品种本来就能在几个列表里），所以：
 * - 全部：所有列表按列表顺序去重合并，加入时间与价取最先出现的那一条；
 * - 未分组：全部里，在任何列表里都没归进分组标题行（#468）下面的品种。
 * 现算、不进存档；面板设置 list 存这两个 id。排序没有列表可存，记在面板设置 viewSort 里。
 */
export const ALL_VIEW = '@all'
export const UNGROUPED_VIEW = '@ungrouped'
export type VirtualView = typeof ALL_VIEW | typeof UNGROUPED_VIEW
export const isVirtualView = (id: unknown): id is VirtualView => id === ALL_VIEW || id === UNGROUPED_VIEW

export function virtualWatchlist(
  lists: readonly Watchlist[],
  view: VirtualView,
  sort: WatchlistSort | null,
): Watchlist {
  const sectioned = new Set<string>()
  if (view === UNGROUPED_VIEW)
    for (const list of lists)
      for (const group of watchlistGroups(list)) if (group.section) for (const ref of group.refs) sectioned.add(ref)
  const seen = new Set<string>()
  const items: WatchlistItem[] = []
  for (const list of lists)
    for (const item of list.items) {
      if (item.type !== 'symbol' || seen.has(item.ref) || sectioned.has(item.ref)) continue
      seen.add(item.ref)
      items.push(item)
    }
  return {
    id: view,
    name: view,
    autoName: { kind: view === ALL_VIEW ? 'all' : 'ungrouped' },
    items,
    sort,
  }
}

/** 虚拟视图的排序存成 'column:d' / 'column:a'；空或认不出是不排序。 */
export function parseViewSort(value: unknown): WatchlistSort | null {
  if (typeof value !== 'string') return null
  const match = /^([A-Za-z]{1,32}):([ad])$/.exec(value)
  return match ? { column: match[1], descending: match[2] === 'd' } : null
}
export const encodeViewSort = (sort: WatchlistSort | null): string =>
  sort ? `${sort.column}:${sort.descending ? 'd' : 'a'}` : ''

/** 自选面板看的东西：列表 id 或虚拟视图；找不到的列表显示第一个（同 resolveWatchlist）。 */
export const resolveView = (lists: readonly Watchlist[], id: unknown, viewSort?: unknown): Watchlist =>
  isVirtualView(id) ? virtualWatchlist(lists, id, parseViewSort(viewSort)) : resolveWatchlist(lists, id)

/** 在虚拟视图里加品种、导入时落到哪个列表：第一个不是旗标的列表（都是旗标就第一个）。 */
export const homeList = (lists: readonly Watchlist[]): Watchlist =>
  lists.find((list) => !list.flag) ?? lists[0] ?? DEFAULT_WATCHLISTS[0]

/** 一个品种在哪些有颜色的列表里（行上画小圆点用）：旗标列表不算（行上已经有旗），except 是不算的那个列表（当前列表）。 */
export const colorsOf = (
  lists: readonly Watchlist[],
  ref: string,
  except?: string,
): { list: Watchlist; color: ListColor }[] =>
  lists.flatMap((list) =>
    list.id !== except &&
    !list.flag &&
    list.color &&
    list.items.some((item) => item.type === 'symbol' && item.ref === ref)
      ? [{ list, color: list.color }]
      : [],
  )
