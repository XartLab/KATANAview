// SPDX-License-Identifier: AGPL-3.0-only
import type { ActionResult } from './types'

// 自选列表（照 OpenMarket Watchlist，2026-10-08 读自其用户指南）：跟账户走，所有工作区共用一份（#39 决定 2）；
// 面板只记自己显示哪个列表。每个账户最多 50 个列表、每个列表最多 250 个品种（OpenMarket 的上限）；
// 最后一个列表删不掉，所以账户里总有一个。排序按列表各自记住（照 OpenMarket），列的 id 由自选面板定，这里只存。
// 条目是带类型的对象：第二版的分区是另一种条目，存档格式不用改（#39 决定 1）。
// 列表的任何修改都是一个 WatchlistAction：界面经 PanelHost、Agent 经 window.katana，都走控制器的同一个入口。

export const MAX_WATCHLISTS = 50
export const MAX_WATCHLIST_SYMBOLS = 250
export const MAX_WATCHLIST_NAME = 64
/** 品种代码的长度上限，跟面板换品种的校验一样。 */
/** 列表里一项品种（`代码@交易所`）的最长字数。 */
export const MAX_REF = 32

export type WatchlistItem = { type: 'symbol'; ref: string }
export type WatchlistSort = { column: string; descending: boolean }

/**
 * 旗标颜色（#703，照 TradingView 自选的 Flag symbol：右键给品种打一种颜色的旗，每种颜色自成一张列表；
 * 颜色集是七色，2026-10-26 读的帮助页「Mastering the TradingView watchlists」没写颜色：待核对）。一个品种同时只有一种旗。
 */
export const FLAG_COLORS = ['red', 'blue', 'green', 'orange', 'purple', 'cyan', 'pink'] as const
export type FlagColor = (typeof FLAG_COLORS)[number]
export const FLAG_NAMES: Record<FlagColor, string> = {
  red: '红旗',
  blue: '蓝旗',
  green: '绿旗',
  orange: '橙旗',
  purple: '紫旗',
  cyan: '青旗',
  pink: '粉旗',
}
const isFlagColor = (value: unknown): value is FlagColor => FLAG_COLORS.includes(value as FlagColor)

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
}

export type WatchlistAction =
  | { type: 'create'; name?: string }
  | { type: 'rename'; list: string; name: string }
  | { type: 'duplicate'; list: string }
  /** 清空：品种都去掉（第二版的分区留着，照 OpenMarket）。 */
  | { type: 'clear'; list: string }
  | { type: 'delete'; list: string }
  | { type: 'add'; list: string; symbols: string[] }
  | { type: 'remove'; list: string; symbols: string[] }
  | { type: 'move'; from: string; to: string; symbols: string[] }
  /** null：不排序，按加进来的顺序。 */
  | { type: 'sort'; list: string; sort: WatchlistSort | null }
  /**
   * 手动排顺序（#704，照 OpenMarket 自选的 Manual order：拖行或 Alt+↑↓）：symbols 按列表里原来的先后一起挪到 before 这个品种前面；
   * before 不给就放到最后。不在列表里的品种不管。
   */
  | { type: 'place'; list: string; symbols: string[]; before?: string }
  /** 收藏 / 取消收藏一个列表。 */
  | { type: 'favorite'; list: string; on: boolean }
  /** 给品种打旗（color 是 null 时摘旗）：先从所有旗标列表里摘掉，再加进这种颜色的列表（没有就建）。 */
  | { type: 'flag'; symbols: string[]; color: FlagColor | null }

/** 新账户有一个空列表。 */
export const DEFAULT_WATCHLISTS: readonly Watchlist[] = [{ id: 'w-default', name: '自选', items: [], sort: null }]

/** 面板记的列表 id 找不到（被删了、还没选过）时显示第一个。 */
export const resolveWatchlist = (lists: readonly Watchlist[], id: unknown): Watchlist =>
  lists.find((list) => list.id === id) ?? lists[0] ?? DEFAULT_WATCHLISTS[0]

export const watchlistSymbols = (list: Watchlist): string[] =>
  list.items.flatMap((item) => (item.type === 'symbol' ? [item.ref] : []))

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
    const items: WatchlistItem[] = []
    for (const item of Array.isArray(entry.items) ? (entry.items as Partial<WatchlistItem>[]) : []) {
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
    const flag = isFlagColor(entry.flag) && !out.some((list) => list.flag === entry.flag) ? entry.flag : null
    out.push({
      id: entry.id,
      name: entry.name.trim(),
      items,
      sort,
      ...(entry.favorite === true ? { favorite: true as const } : {}),
      ...(flag ? { flag } : {}),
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

/** 没给名字的新列表叫「列表 N」，N 取没用过的最小数。 */
function nextName(lists: readonly Watchlist[]): string {
  const names = new Set(lists.map((list) => list.name))
  let n = lists.length + 1
  while (names.has(`列表 ${n}`)) n += 1
  return `列表 ${n}`
}

function cleanSymbols(symbols: readonly string[]): string[] | string {
  const out: string[] = []
  for (const symbol of symbols) {
    if (typeof symbol !== 'string' || !isText(symbol, MAX_REF)) return '品种代码长度 1–32'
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

/** 挪品种：symbols 一起插到 before 前面（不给放最后）。锚点自己也在挪的里面时（放回原处、多选拖进选区）往后找第一个不挪的当锚点。 */
function placeSymbols(items: readonly WatchlistItem[], symbols: readonly string[], before: string | undefined) {
  const moving = new Set(symbols)
  if (before !== undefined && moving.has(before)) {
    const from = items.findIndex((item) => item.ref === before)
    before = items.slice(from + 1).find((item) => !moving.has(item.ref))?.ref
  }
  const picked = items.filter((item) => moving.has(item.ref))
  const rest = items.filter((item) => !moving.has(item.ref))
  const anchor = before === undefined ? -1 : rest.findIndex((item) => item.ref === before)
  const at = anchor < 0 ? rest.length : anchor
  return [...rest.slice(0, at), ...picked, ...rest.slice(at)]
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
): WatchlistOutcome {
  const same = (result: ActionResult): WatchlistOutcome => ({ lists: lists as Watchlist[], result })
  const replace = (id: string, next: Watchlist, result: ActionResult = ok()): WatchlistOutcome => ({
    lists: lists.map((list) => (list.id === id ? next : list)),
    result,
  })
  const find = (id: string) => lists.find((list) => list.id === id)

  switch (action.type) {
    case 'create': {
      if (lists.length >= MAX_WATCHLISTS) return same(fail(`最多 ${MAX_WATCHLISTS} 个列表`))
      const name = action.name?.trim() || nextName(lists)
      if (name.length > MAX_WATCHLIST_NAME) return same(fail(`名字最多 ${MAX_WATCHLIST_NAME} 字`))
      const id = newId()
      return { lists: [...lists, { id, name, items: [], sort: null }], result: ok(`已新建「${name}」`, id) }
    }
    case 'rename': {
      const list = find(action.list)
      if (!list) return same(fail('列表不存在'))
      const name = action.name.trim()
      if (!name) return same(fail('名字不能为空'))
      if (list.flag) return same(fail('旗标列表的名字跟着颜色，不能改'))
      if (name.length > MAX_WATCHLIST_NAME) return same(fail(`名字最多 ${MAX_WATCHLIST_NAME} 字`))
      return name === list.name ? same(ok()) : replace(list.id, { ...list, name })
    }
    case 'duplicate': {
      const index = lists.findIndex((list) => list.id === action.list)
      if (index < 0) return same(fail('列表不存在'))
      if (lists.length >= MAX_WATCHLISTS) return same(fail(`最多 ${MAX_WATCHLISTS} 个列表`))
      const source = lists[index]
      const id = newId()
      const name = `${source.name} 副本`.slice(0, MAX_WATCHLIST_NAME)
      const { flag: _flag, favorite: _favorite, ...rest } = source
      const copy: Watchlist = {
        ...rest,
        id,
        name,
        items: source.items.map((item) => ({ ...item })),
        sort: source.sort && { ...source.sort },
      }
      return {
        lists: [...lists.slice(0, index + 1), copy, ...lists.slice(index + 1)],
        result: ok(`已复制为「${name}」`, id),
      }
    }
    case 'clear': {
      const list = find(action.list)
      if (!list) return same(fail('列表不存在'))
      const items = list.items.filter((item) => item.type !== 'symbol')
      return items.length === list.items.length ? same(ok()) : replace(list.id, { ...list, items })
    }
    case 'delete': {
      if (!find(action.list)) return same(fail('列表不存在'))
      if (lists.length === 1) return same(fail('最后一个列表不能删'))
      return { lists: lists.filter((list) => list.id !== action.list), result: ok() }
    }
    case 'add': {
      const list = find(action.list)
      if (!list) return same(fail('列表不存在'))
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
          ? flagged(replace(list.id, next, ok(`列表满了（最多 ${MAX_WATCHLIST_SYMBOLS} 个），${skipped} 个没加进去`)))
          : same(fail(`列表满了（最多 ${MAX_WATCHLIST_SYMBOLS} 个）`))
      return added ? flagged(replace(list.id, next)) : same(ok('已经在列表里'))
    }
    case 'remove': {
      const list = find(action.list)
      if (!list) return same(fail('列表不存在'))
      const drop = new Set(action.symbols)
      const items = list.items.filter((item) => item.type !== 'symbol' || !drop.has(item.ref))
      return items.length === list.items.length ? same(ok()) : replace(list.id, { ...list, items })
    }
    case 'move': {
      const from = find(action.from)
      const to = find(action.to)
      if (!from || !to) return same(fail('列表不存在'))
      if (from.id === to.id) return same(fail('源列表和目标列表是同一个'))
      const symbols = cleanSymbols(action.symbols)
      if (typeof symbols === 'string') return same(fail(symbols))
      const moving = symbols.filter((symbol) => watchlistSymbols(from).includes(symbol))
      const { list: target, skipped } = addTo(to, moving)
      // 放不下就一个都不挪，免得一半在源、一半在目标。
      if (skipped > 0) return same(fail(`「${to.name}」放不下（最多 ${MAX_WATCHLIST_SYMBOLS} 个）`))
      const drop = new Set(moving)
      const source = { ...from, items: from.items.filter((item) => item.type !== 'symbol' || !drop.has(item.ref)) }
      if (!moving.length) return same(ok())
      const moved = lists.map((list) => (list.id === from.id ? source : list.id === to.id ? target : list))
      return { lists: to.flag ? unflagElsewhere(moved, to.id, moving) : moved, result: ok() }
    }
    case 'sort': {
      const list = find(action.list)
      if (!list) return same(fail('列表不存在'))
      const sort =
        action.sort && isText(action.sort.column, 32)
          ? { column: action.sort.column, descending: action.sort.descending === true }
          : null
      if (action.sort && !sort) return same(fail('排序的列不合法'))
      const unchanged =
        sort === null
          ? list.sort === null
          : list.sort?.column === sort.column && list.sort.descending === sort.descending
      return unchanged ? same(ok()) : replace(list.id, { ...list, sort })
    }
    case 'place': {
      const list = find(action.list)
      if (!list) return same(fail('列表不存在'))
      const symbols = cleanSymbols(action.symbols)
      if (typeof symbols === 'string') return same(fail(symbols))
      if (action.before !== undefined && !watchlistSymbols(list).includes(action.before))
        return same(fail('品种不在列表里'))
      const items = placeSymbols(list.items, symbols, action.before)
      const unchanged = items.every((item, index) => item === list.items[index])
      return unchanged ? same(ok()) : replace(list.id, { ...list, items })
    }
    case 'favorite': {
      const list = find(action.list)
      if (!list) return same(fail('列表不存在'))
      if (action.on === (list.favorite === true)) return same(ok())
      const { favorite: _old, ...rest } = list
      return replace(list.id, action.on ? { ...rest, favorite: true } : rest)
    }
    case 'flag': {
      const symbols = cleanSymbols(action.symbols)
      if (typeof symbols === 'string') return same(fail(symbols))
      if (action.color !== null && !isFlagColor(action.color)) return same(fail('不认识的旗标颜色'))
      let next = unflagElsewhere(lists as Watchlist[], '', symbols)
      const color = action.color
      if (color === null) return { lists: next, result: ok() }
      let target = next.find((list) => list.flag === color)
      if (!target) {
        if (next.length >= MAX_WATCHLISTS)
          return same(fail(`最多 ${MAX_WATCHLISTS} 个列表，建不了「${FLAG_NAMES[color]}」`))
        target = { id: newId(), name: FLAG_NAMES[color], items: [], sort: null, flag: color }
        next = [...next, target]
      }
      const { list: flagged, skipped } = addTo(target, symbols)
      if (skipped > 0) return same(fail(`「${target.name}」满了（最多 ${MAX_WATCHLIST_SYMBOLS} 个）`))
      return { lists: next.map((list) => (list.id === flagged.id ? flagged : list)), result: ok(undefined, flagged.id) }
    }
  }
}

/** 品种搜索里点一下（照 OpenMarket 的勾选）：不在列表里就加，在就去掉。done 是成功时说的话。 */
export function toggleSymbol(list: Watchlist, ref: string): { action: WatchlistAction; done: string } {
  return watchlistSymbols(list).includes(ref)
    ? { action: { type: 'remove', list: list.id, symbols: [ref] }, done: `已从「${list.name}」去掉 ${ref}` }
    : { action: { type: 'add', list: list.id, symbols: [ref] }, done: `已加进「${list.name}」：${ref}` }
}
