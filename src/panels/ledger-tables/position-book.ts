// SPDX-License-Identifier: AGPL-3.0-only
import { isSlice, strategyLots } from './strategy-lots'
import type { Owner } from './attribution'
import type { CloseOrder } from '@katanaview/market/wire/trading'
import { categoryName, parseSymbolRef, type AssetClass } from '@katanaview/market/catalog'
import { translateText } from '../../i18n/translate-message'
import {
  canon,
  sellBalance,
  D,
  dec,
  parseDec,
  priceMovePercent,
  ZERO,
  bookLeaves,
  type BookAccount,
  type BookInput,
  type BookLeaf,
  type Dec,
  type SimTag,
  sumMoney,
  type Leg,
  type Money,
} from '@katanaview/ledger'
import type { ContractLot } from './contract-lot'
import { i18n, type MessageDescriptor } from '@lingui/core'
import { msg, plural, t } from '@lingui/core/macro'
import { nearestRisk, earliest, positionRisk, type PositionRisk } from './position-risk'
import type { MarginViews } from './use-margin-account'
import type { SortSpec } from '../kit/table/data-table-model'

// 仓位簿（PositionBook，#333）的显示逻辑：把叶行（src/portfolio/book-leaves.ts，从台账的持仓、在途委托、行情算出）按五种视角聚合成分组行。
// 规格：KATANAview 设计系统 components/PositionBook/README.md、portfolio.md §2–§3、product.md §3（读自该仓库，2026-10-16）。
// 持仓是 Fact，在途是已接受的 Plan，两者永不相加（要 Projected 去 RebalanceDesk）；浮盈、市值用实时价算，所以是「估算」。

export type BookView = 'symbol' | 'account' | 'strategy' | 'assetClass' | 'symbolAccount'
/** 视角的名字是消息描述符（静态表，显示处用 i18n._ 翻）。 */
export const BOOK_VIEWS: readonly (readonly [BookView, MessageDescriptor])[] = [
  ['symbol', msg`品种`],
  ['account', msg`账户`],
  ['strategy', msg`策略`],
  ['assetClass', msg`资产类别`],
  ['symbolAccount', msg`品种×账户`],
]
export const DEFAULT_VIEW: BookView = 'symbol'
export const viewName = (view: BookView): string => i18n._(BOOK_VIEWS.find(([id]) => id === view)![1])
export const bookView = (value: unknown): BookView => BOOK_VIEWS.find(([id]) => id === value)?.[0] ?? DEFAULT_VIEW

/** 分组行一开始是展开还是折叠：品种视角盯总敞口，默认折叠；品种×账户是看分布，默认全展开。 */
export const startsExpanded = (view: BookView): boolean => view === 'symbolAccount'

/** 模拟账户的标的悬停说明。 */
export const SIM_TAG_HINT: Record<SimTag, MessageDescriptor> = {
  PAPER: msg({ message: '模拟账户，不是实盘', context: 'tooltip' }),
  SIM: msg({ message: '回放账户，用历史行情撮合，不是实盘', context: 'tooltip' }),
  LIVE: msg({ message: '实盘账户：交易所的真实账户', context: 'tooltip' }),
}

/** 账户牌的字（#1459）：模拟、回放、实盘三种分开写，不混。 */
export const SIM_TAG_NAME: Record<SimTag, MessageDescriptor> = {
  PAPER: msg({ message: '模拟', context: 'account badge' }),
  SIM: msg({ message: '回放', context: 'account badge' }),
  LIVE: msg({ message: '实盘', context: 'account badge' }),
}

export const NO_STRATEGY = msg`未归属`
export const NO_CLASS = msg`其他`

// ---- 显示行：分组行与叶行 ----

/** 要平的一条仓位：哪个账户、哪个品种、记账的腿，和现在的有符号数量。 */
export type CloseLeg = {
  accountId: string
  instrument: string
  leg: Leg
  /** OKX 的永续：平的是全仓还是逐仓那一份。 */
  mode?: 'cross' | 'isolated'
  qty: string
  /** qty 是张数（合约面值没读到）。 */
  contracts?: true
  /** 全平、反手会撤的挂单，服务照这一刻读的；还没问到是空的。 */
  orders?: CloseOrder[]
  /** 挂单没读全。 */
  unread?: true
}
export const closeLegOf = (leaf: BookLeaf): CloseLeg => ({
  accountId: leaf.account.id,
  instrument: leaf.instrument,
  leg: leaf.leg,
  ...(leaf.mode ? { mode: leaf.mode } : {}),
  qty: leaf.qty,
})

export type BookRow = {
  id: string
  kind: 'group' | 'leaf'
  /** 缩进级：分组行 0，子行 1。 */
  level: 0 | 1
  expandable: boolean
  expanded: boolean
  /** 第一列：账户短码（橙）、主文字、淡色的补充（交易所）。 */
  lead: string | null
  leadHint: string | null
  main: string
  note: string
  /** 「×3 账户」「×2 品种」这样的折叠计数。 */
  count: string | null
  /** 账户牌：单一来源写它的牌；分组里混了几种写 mixed（含模拟 / 回放）或 mixedLive（含实盘）。 */
  sim: SimTag | 'mixed' | 'mixedLive' | null
  /** 交易所账户的账户通道断开：数据可能过期（分组行：有一个就算）。 */
  stale: boolean
  /** 最近一次对账与交易所不符（分组行：有一个就算）。 */
  mismatch: boolean
  /** 这一行对应单个品种（品种分组行、叶行），点它可以让联动的图换品种。 */
  instrument: string | null
  /** 有符号数量；非品种的分组行加不出有意义的总量，是 null。 */
  qty: string | null
  /** T+1 下能卖的量（还没扣挂单）。 */
  avail: string | null
  /** 今天买入、T+1 锁住的量与挂卖占用的量：可卖少于持仓时说清是哪一部分卡住的。 */
  t1Locked: string | null
  reserved: string | null
  /** 持有的仓位数（叶行 1 或 0）。 */
  holdings: number
  inflight: string | null
  flightOrders: number
  avgPrice: string | null
  last: string | null
  /** 浮动盈亏按哪个价算（有快照的账户是标记价）；分组行里几个价不一样是 null。 */
  mark: string | null
  /** 浮动盈亏的价停在哪一刻（分组行取最早的）；都在走是 null。 */
  stoppedAt: number | null
  /** 价格写几位小数；不知道是 null。 */
  pricePlaces: number | null
  /** 数量写几位小数（品种的数量步长）；不知道是 null。 */
  qtyPlaces: number | null
  /** 按张成交的品种：数量后写单位、悬停写张数（见 contract-lot）。 */
  lot?: ContractLot | null
  /** 同一品种的几行现价不一样（回放账户用回放那一刻的价，别的账户用实时价）：分组行不写一个现价。 */
  mixedLast: boolean
  openPnl: Money[] | null
  mv: Money[] | null
  notional: 'all' | 'some' | null
  weight: number | null
  /** 有几个持有的仓位没有行情，没算进浮盈与市值。 */
  missing: number
  /** 浮盈、市值里有用实时价算出来的数。 */
  estimated: boolean
  /** 表里不止一个币种：每个金额都带币种。 */
  showCurrency: boolean
  closedPnl: Money[]
  fees: Money[]
  /** 止盈价、止损价：只有叶行读得到（分组行里几条腿的价不能合计）；没设是 null。 */
  takeProfit: string | null
  stopLoss: string | null
  stopDistance: number | undefined
  /** 强平价、保证金的读数：叶行是自己的；分组行是底下离强平最近的那份（几份时只写距离，别的列合计不了）。没有持仓是 null。 */
  risk: PositionRisk | null
  /** 这一行底下持有的仓位（叶行一条或零条，分组行是下面所有持仓的腿）：平仓、反手、全平要平的就是它们。 */
  legs: CloseLeg[]
  /** 这一行的盈亏由哪几个（账户、品种）的成交算出来（叶行一个，分组行是底下所有叶行；已平完没有持仓的行也有）：点盈亏数字列出这些成交（#1992）。 */
  sources: { accountId: string; instrument: string }[]
  /** 这行排在哪（没有指定排序时）。 */
  order: string
  /** 浮盈在同层、同币种的行里的相对大小（−1…1），浮盈格里画一道横条；只有一个币种的行才有。 */
  pnlShare?: number
}

/** 现在还能再下卖单的量：T+1 可卖减去挂卖占用，不足记 0（台账包 sellableBreakdown 的 sellable）；非品种的分组行是 null。 */
export function sellableNow(row: Pick<BookRow, 'avail' | 'reserved'>): string | null {
  if (row.avail === null) return null
  return canon(sellBalance(dec(row.avail).abs(), dec(row.reserved ?? '0')))
}

export type BookTotals = {
  /** 品种数。 */
  instruments: number
  /** 叶行的数量。 */
  rows: number
  /** 不含名义（期货、永续）的市值合计。 */
  marketValue: Money[]
  /** 期货、永续的名义市值合计（绝对值）。 */
  notional: Money[]
  openPnl: Money[]
  missing: number
  estimated: boolean
  showCurrency: boolean
}

export type BookGroup = { row: BookRow; children: BookRow[] }
export type BookTree = {
  view: BookView
  groups: BookGroup[]
  totals: BookTotals
  /** 仓位所在的账户（按短码排）。 */
  accounts: BookAccount[]
  /** 聚合用的叶行：头部的合计（book-overview.ts）用同一份，跟表对得上。 */
  leaves: readonly BookLeaf[]
}

const sumOf = (values: readonly (Money | null)[]): Money[] | null => {
  const known = values.filter((money) => money !== null)
  return known.length === 0 ? null : sumMoney(known)
}
const moneyOf = (leaf: BookLeaf, amount: string | null): Money | null =>
  amount === null ? null : { currency: leaf.currency, amount }

const venueName = (instrument: string): string => translateText(parseSymbolRef(instrument).venue?.name ?? '')
const codeOf = (instrument: string): string => parseSymbolRef(instrument).code

const classLabel = (id: string | null): string =>
  id === null ? i18n._(NO_CLASS) : translateText(categoryName(id as AssetClass))

const instrumentCount = (leaves: readonly BookLeaf[]) => new Set(leaves.map((leaf) => leaf.instrument)).size
const accountCount = (leaves: readonly BookLeaf[]) => new Set(leaves.map((leaf) => leaf.account.id)).size

function simOf(leaves: readonly BookLeaf[]): BookRow['sim'] {
  const tags = new Set(leaves.map((leaf) => leaf.account.sim))
  if (tags.size === 1) return [...tags][0]
  if (tags.has('LIVE')) return 'mixedLive'
  return [...tags].some((tag) => tag !== null) ? 'mixed' : null
}

function notionalOf(leaves: readonly BookLeaf[]): BookRow['notional'] {
  const valued = leaves.filter((leaf) => leaf.mv !== null)
  if (valued.length === 0) return null
  const some = valued.filter((leaf) => leaf.notional).length
  return some === 0 ? null : some === valued.length ? 'all' : 'some'
}

/** 聚合：数量、市值、盈亏求和；均价按数量（绝对值）加权。同品种的叶行才有总量与均价。 */
function aggregate(leaves: readonly BookLeaf[], sameInstrument: boolean, riskOf: RiskOf) {
  const held = leaves.filter((leaf) => leaf.held)
  const pnl = sumOf(held.map((leaf) => moneyOf(leaf, leaf.openPnl)))
  const mv = sumOf(leaves.map((leaf) => moneyOf(leaf, leaf.mv)))
  const weights = leaves.filter((leaf) => leaf.weight !== null)
  const currencies = new Set(weights.map((leaf) => leaf.currency))
  let avgPrice: string | null = null
  if (sameInstrument) {
    let size = ZERO
    let cost = ZERO
    for (const leaf of held) {
      if (leaf.avgPrice === null) continue
      size = size.plus(dec(leaf.qty).abs())
      cost = cost.plus(dec(leaf.qty).abs().times(dec(leaf.avgPrice)))
    }
    if (size.gt(0)) avgPrice = canon(cost.div(size))
  }
  const sum = (pick: (leaf: BookLeaf) => string) =>
    canon(leaves.reduce((total, leaf) => total.plus(dec(pick(leaf))), ZERO))
  const lasts = [...new Set(leaves.flatMap((leaf) => (leaf.last === null ? [] : [leaf.last])))]
  const mixedLast = lasts.length > 1
  const marks = [...new Set(leaves.flatMap((leaf) => (leaf.held ? [leaf.mark] : [])))]
  return {
    qty: sameInstrument ? sum((leaf) => leaf.qty) : null,
    avail: sameInstrument && !leaves.some(isSlice) ? sum((leaf) => leaf.avail) : null,
    t1Locked: sameInstrument && !leaves.some(isSlice) ? sum((leaf) => leaf.t1Locked) : null,
    reserved: sameInstrument && !leaves.some(isSlice) ? sum((leaf) => leaf.reserved) : null,
    inflight: sameInstrument && !leaves.some(isSlice) ? sum((leaf) => leaf.inflight) : null,
    avgPrice,
    last: sameInstrument && !mixedLast ? (lasts[0] ?? null) : null,
    mixedLast: sameInstrument && mixedLast,
    stoppedAt: earliest(leaves.map((leaf) => leaf.stoppedAt)),
    mark: sameInstrument && marks.length === 1 ? marks[0]! : null,
    pricePlaces: sameInstrument ? (leaves[0]?.pricePlaces ?? null) : null,
    qtyPlaces: sameInstrument ? (leaves[0]?.qtyPlaces ?? null) : null,
    openPnl: pnl,
    mv,
    weight:
      weights.length > 0 && currencies.size === 1 ? weights.reduce((total, leaf) => total + leaf.weight!, 0) : null,
    missing: held.filter((leaf) => leaf.mv === null).length,
    estimated: leaves.some((leaf) => leaf.mv !== null || leaf.openPnl !== null),
    holdings: held.length,
    flightOrders: leaves.reduce((total, leaf) => total + leaf.flightOrders, 0),
    notional: notionalOf(leaves),
    closedPnl: sumMoney(leaves.flatMap((leaf) => leaf.closedPnl)),
    fees: sumMoney(leaves.flatMap((leaf) => leaf.fees)),
    takeProfit: null,
    stopLoss: null,
    stopDistance: held.reduce<number | undefined>((nearest, leaf) => {
      const gap = stopDistance(leaf)
      return gap !== undefined && (nearest === undefined || gap < nearest) ? gap : nearest
    }, undefined),
    risk: held.some(isSlice) ? null : nearestRisk(held.map(riskOf)),
    legs: held.some(isSlice) ? [] : held.map(closeLegOf),
    sources: leaves.some(isSlice)
      ? []
      : leaves.map((leaf) => ({ accountId: leaf.account.id, instrument: leaf.instrument })),
  }
}

/** 全仓 / 逐仓。 */
export const modeName = (mode: 'cross' | 'isolated'): string => (mode === 'cross' ? t`全仓` : t`逐仓`)

export type RiskOf = (leaf: BookLeaf) => PositionRisk | null

function leafRow(leaf: BookLeaf, view: BookView, showCurrency: boolean, riskOf: RiskOf): BookRow {
  const underSymbol = view === 'symbol' || view === 'symbolAccount'
  const underAccount = view === 'account'
  const own = {
    lead: underAccount ? null : leaf.account.code,
    leadHint: underAccount ? null : leaf.account.name,
    main: underSymbol ? leaf.account.name : codeOf(leaf.instrument),
    note: [underSymbol ? '' : venueName(leaf.instrument), leaf.mode ? modeName(leaf.mode) : '']
      .filter((part) => part !== '')
      .join(' · '),
  }
  const money = (amount: string | null) => (amount === null ? null : [{ currency: leaf.currency, amount }])
  return {
    id: leaf.id,
    kind: 'leaf',
    level: 1,
    expandable: false,
    expanded: false,
    ...own,
    count: null,
    sim: leaf.account.sim,
    stale: leaf.account.stale,
    mismatch: leaf.account.mismatch.has(leaf.instrument),
    instrument: leaf.instrument,
    qty: leaf.qty,
    avail: isSlice(leaf) ? null : leaf.avail,
    t1Locked: isSlice(leaf) ? null : leaf.t1Locked,
    reserved: isSlice(leaf) ? null : leaf.reserved,
    holdings: leaf.held ? 1 : 0,
    inflight: isSlice(leaf) ? null : leaf.inflight,
    flightOrders: leaf.flightOrders,
    avgPrice: leaf.avgPrice,
    last: leaf.last,
    mark: leaf.mark,
    stoppedAt: leaf.stoppedAt,
    mixedLast: false,
    pricePlaces: leaf.pricePlaces,
    qtyPlaces: leaf.qtyPlaces,
    openPnl: money(leaf.openPnl),
    mv: money(leaf.mv),
    notional: leaf.mv !== null && leaf.notional ? 'all' : null,
    weight: leaf.weight,
    missing: leaf.held && leaf.mv === null ? 1 : 0,
    estimated: leaf.mv !== null || leaf.openPnl !== null,
    showCurrency,
    closedPnl: leaf.closedPnl,
    fees: leaf.fees,
    takeProfit: leaf.takeProfit,
    stopLoss: leaf.stopLoss,
    stopDistance: stopDistance(leaf),
    risk: isSlice(leaf) ? null : riskOf(leaf),
    legs: leaf.held && !isSlice(leaf) ? [closeLegOf(leaf)] : [],
    sources: isSlice(leaf) ? [] : [{ accountId: leaf.account.id, instrument: leaf.instrument }],
    order: `${underSymbol ? String(leaf.account.index).padStart(6, '0') : codeOf(leaf.instrument)}\u0000${leaf.id}`,
  }
}

function groupRow(
  view: BookView,
  key: string,
  leaves: readonly BookLeaf[],
  showCurrency: boolean,
  riskOf: RiskOf,
): BookRow {
  const first = leaves[0]
  const underSymbol = view === 'symbol' || view === 'symbolAccount'
  const total = aggregate(leaves, underSymbol, riskOf)
  const titles =
    view === 'account'
      ? {
          lead: first.account.code,
          leadHint: first.account.name,
          main: first.account.name,
          note: '',
          count: t`×${plural(instrumentCount(leaves), { other: '# 品种' })}`,
          order: String(first.account.index).padStart(6, '0'),
        }
      : view === 'strategy'
        ? {
            lead: null,
            leadHint: null,
            main: first.strategy ?? i18n._(NO_STRATEGY),
            note: '',
            count: t`×${plural(accountCount(leaves), { other: '# 账户' })}`,
            order: first.strategy === null ? '￿' : first.strategy,
          }
        : view === 'assetClass'
          ? {
              lead: null,
              leadHint: null,
              main: classLabel(first.assetClass),
              note: '',
              count: t`×${plural(instrumentCount(leaves), { other: '# 品种' })}`,
              order: first.assetClass === null ? '￿' : classLabel(first.assetClass),
            }
          : {
              lead: null,
              leadHint: null,
              main: codeOf(first.instrument),
              note: venueName(first.instrument),
              count: t`×${plural(accountCount(leaves), { other: '# 账户' })}`,
              order: codeOf(first.instrument),
            }
  return {
    id: `group\u0000${view}\u0000${key}`,
    kind: 'group',
    level: 0,
    expandable: true,
    expanded: false,
    ...titles,
    sim: simOf(leaves),
    stale: leaves.some((leaf) => leaf.account.stale),
    mismatch: leaves.some((leaf) => leaf.account.mismatch.has(leaf.instrument)),
    instrument: underSymbol ? first.instrument : null,
    ...total,
    showCurrency,
  }
}

/** 台账 → 叶行 → 按视角聚合的树（还没排序、没展开）。 */
export function bookRisk(input: BookInput, margins: MarginViews): RiskOf {
  const accountOf = new Map(input.accounts.map((account) => [account.id, account]))
  const riskOf: RiskOf = (leaf) =>
    leaf.held
      ? positionRisk({
          account: accountOf.get(leaf.account.id),
          instrument: leaf.instrument,
          kind: input.specs.get(leaf.instrument)?.kind,
          leg: leaf.leg,
          mode: leaf.mode,
          qty: leaf.qty,
          pricePlaces: leaf.pricePlaces,
          margin: margins.get(leaf.account.id),
        })
      : null
  return riskOf
}
export type LotOf = (instrument: string) => ContractLot | null
export function buildBook(
  input: BookInput & { ownerOf?: (id: string) => Owner; lotOf?: LotOf },
  view: BookView,
  margins: MarginViews = new Map(),
): BookTree {
  const leaves = bookLeaves(input)
  if (view === 'strategy' && input.ownerOf) {
    const split = strategyLots(input.positions, input.specs, input.ownerOf)
    return groupBook(
      leaves.flatMap((l) => split(l).map((x) => x.leaf)),
      view,
      bookRisk(input, margins),
      input.lotOf,
    )
  }
  return groupBook(leaves, view, bookRisk(input, margins), input.lotOf)
}

export function groupBook(leaves: readonly BookLeaf[], view: BookView, riskOf: RiskOf, lotOf?: LotOf): BookTree {
  const showCurrency = new Set(leaves.filter((leaf) => leaf.currency !== '').map((leaf) => leaf.currency)).size > 1
  const keyOf = (leaf: BookLeaf): string =>
    view === 'account'
      ? leaf.account.id
      : view === 'strategy'
        ? (leaf.strategy ?? '')
        : view === 'assetClass'
          ? (leaf.assetClass ?? '')
          : leaf.instrument
  const buckets = new Map<string, BookLeaf[]>()
  for (const leaf of leaves) buckets.set(keyOf(leaf), [...(buckets.get(keyOf(leaf)) ?? []), leaf])
  const groups = [...buckets].map(([key, members]): BookGroup => {
    const row = groupRow(view, key, members, showCurrency, riskOf)
    const children = members.map((leaf) => leafRow(leaf, view, showCurrency, riskOf)).sort(byOrder)
    return { row, children }
  })
  groups.sort((a, b) => byOrder(a.row, b.row))
  for (const row of groups.flatMap((group) => [group.row, ...group.children]))
    if (row.instrument !== null) row.lot = lotOf?.(row.instrument) ?? null

  const held = leaves.filter((leaf) => leaf.held)
  const valued = leaves.filter((leaf) => leaf.mv !== null)
  const totals: BookTotals = {
    instruments: instrumentCount(leaves),
    rows: leaves.length,
    marketValue: sumMoney(valued.filter((leaf) => !leaf.notional).map((leaf) => moneyOf(leaf, leaf.mv)!)),
    notional: sumMoney(
      valued.filter((leaf) => leaf.notional).map((leaf) => moneyOf(leaf, dec(leaf.mv!).abs().toFixed())!),
    ),
    openPnl: sumMoney(held.flatMap((leaf) => (leaf.openPnl === null ? [] : [moneyOf(leaf, leaf.openPnl)!]))),
    missing: held.filter((leaf) => leaf.mv === null).length,
    estimated: leaves.some((leaf) => leaf.mv !== null || leaf.openPnl !== null),
    showCurrency,
  }
  const accounts = [...new Map(leaves.map((leaf) => [leaf.account.id, leaf.account])).values()].sort(
    (a, b) => a.index - b.index,
  )
  return { view, groups, totals, accounts, leaves }
}

const byOrder = (a: { order: string }, b: { order: string }): number =>
  a.order.localeCompare(b.order, 'zh-CN', { numeric: true })

// ---- 排序与展开 ----

/**
 * 浮盈 %：价差 ÷ 开仓均价（#1732 F4，用户 2026-11-10 定；与图上持仓线选「百分比」同一个算式）。叶行直接算；
 * 分组行只有同一个品种、现价只有一个、底下各条腿方向一致时才有（均价是加权的，多空对冲的净数量算不出有意义的百分比）；没有行情、没有持仓是 null。
 */
export function openPnlPercent(row: BookRow): Dec | null {
  if (row.holdings === 0 || row.qty === null) return null
  if (row.kind === 'group' && new Set(row.legs.map((leg) => dec(leg.qty).gt(0))).size > 1) return null
  return priceMovePercent(row.qty, row.avgPrice, row.mark)
}

export function stopDistance(row: Pick<BookRow, 'mark' | 'last' | 'stoppedAt' | 'stopLoss'>) {
  const price = row.mark ?? row.last
  return row.stoppedAt === null && price && Number(price) > 0 && row.stopLoss !== null
    ? Math.abs(Number(row.stopLoss) / Number(price) - 1) * 100
    : undefined
}

/** 列头排序用的值：数值列给十进制字符串或数字，文字列给字，没有值给 undefined（排最后）。 */
export function sortValue(row: BookRow, column: string): string | number | undefined {
  const first = (list: Money[] | null) => list?.[0]?.amount
  switch (column) {
    case 'instrument':
      return row.order
    case 'size':
      return row.qty ?? String(row.holdings)
    case 'inflight':
      return row.inflight ?? undefined
    case 'avgPrice':
      return row.avgPrice ?? undefined
    case 'last':
      return row.last ?? undefined
    case 'liquidation':
      return row.holdings === 1 ? (row.risk?.liquidationPrice ?? undefined) : undefined
    case 'stopDistance':
      return row.stopDistance
    case 'liqDistance':
      return row.risk?.percent ?? undefined
    case 'margin':
      return row.holdings === 1 ? (row.risk?.margin ?? undefined) : undefined
    case 'marginRatio':
      return row.holdings === 1 ? (row.risk?.ratio ?? undefined) : undefined
    case 'openPnl':
      return first(row.openPnl)
    case 'mv':
      return first(row.mv)
    case 'weight':
      return row.weight ?? undefined
    case 'openPnlPct':
      return openPnlPercent(row)?.toFixed()
    case 'takeProfit':
      return row.takeProfit ?? undefined
    case 'stopLoss':
      return row.stopLoss ?? undefined
    case 'closedPnl':
      return first(row.closedPnl) ?? '0'
    case 'fees':
      return first(row.fees) ?? '0'
    default:
      return undefined
  }
}

function compareValues(a: string | number | undefined, b: string | number | undefined): number {
  if (a === undefined || b === undefined) return a === undefined ? (b === undefined ? 0 : 1) : -1
  const left = typeof a === 'number' ? new D(a) : parseDec(a)
  const right = typeof b === 'number' ? new D(b) : parseDec(b)
  if (left && right) return left.comparedTo(right) ?? 0
  return String(a).localeCompare(String(b), 'zh-CN', { numeric: true })
}

/**
 * 要画的行：排序只在分组层生效，子行跟着父行、保持原来的次序；折叠的分组不带子行。
 * 没有值的排最后，升降序都一样（同 DataTable 的 sortUndefined）。
 */
export function visibleRows(tree: BookTree, sort: SortSpec | null, isExpanded: (row: BookRow) => boolean): BookRow[] {
  const groups = sort
    ? [...tree.groups].sort((a, b) => {
        const left = sortValue(a.row, sort.id)
        const right = sortValue(b.row, sort.id)
        if (left === undefined || right === undefined) return compareValues(left, right)
        return sort.desc ? -compareValues(left, right) : compareValues(left, right)
      })
    : tree.groups
  return groups.flatMap(({ row, children }) => {
    const expanded = isExpanded(row)
    return [{ ...row, expanded }, ...(expanded ? children : [])]
  })
}

/** 全部分组行的 id（展开全部 / 折叠全部用）。 */
export const groupIds = (tree: BookTree): string[] => tree.groups.map(({ row }) => row.id)

/** 给浮盈横条算相对大小：同一层（分组 / 子行）、同一币种里按绝对值最大的那个归一。 */
export function withPnlShare(rows: readonly BookRow[]): BookRow[] {
  const single = (row: BookRow) => (row.holdings > 0 && row.openPnl?.length === 1 ? row.openPnl[0] : null)
  const extent = new Map<string, number>()
  for (const row of rows) {
    const pnl = single(row)
    if (!pnl) continue
    const key = `${row.level}\u0000${pnl.currency}`
    extent.set(key, Math.max(extent.get(key) ?? 0, Math.abs(Number(pnl.amount))))
  }
  return rows.map((row) => {
    const pnl = single(row)
    const max = pnl ? (extent.get(`${row.level}\u0000${pnl.currency}`) ?? 0) : 0
    return pnl && max > 0 ? { ...row, pnlShare: Number(pnl.amount) / max } : row
  })
}
