import { categoryName, parseSymbolRef, type AssetClass } from '@katanaview/market'
import type { PositionRow } from '../../ledger/derive'
import { canon, D, dec, parseDec, ZERO, type Dec } from '../../ledger/num'
import { pnlCurrency } from '../../ledger/pairing'
import type { Account, AccountSource, InstrumentSpec, Money, Order } from '../../ledger/types'
import { exitLegOf } from '../../execution'
import type { SortSpec } from '../kit/data-table-model'
import { positionOpenPnl, sumMoney, type Prices } from '../ledger-tables/ledger-view'

// 仓位簿（PositionBook，#333）的纯逻辑：从台账的持仓、在途委托、行情算出叶行（一个账户的一个品种），再按五种视角聚合成分组行。
// 规格：KATANAview 设计系统 components/PositionBook/README.md、portfolio.md §2–§3、product.md §3（读自该仓库，2026-10-16）。
// 持仓是 Fact，在途是已接受的 Plan，两者永不相加（要 Projected 去 RebalanceDesk）；浮盈、市值用实时价算，所以是「估算」。
// 台账里没有策略、没有交收规则、没有汇率：这三处各留一个注入点（strategyOf、sellable、不跨币种求和），不猜（决策记录 0005）。

export type BookView = 'symbol' | 'account' | 'strategy' | 'assetClass' | 'symbolAccount'
export const BOOK_VIEWS: readonly (readonly [BookView, string])[] = [
  ['symbol', '品种'],
  ['account', '账户'],
  ['strategy', '策略'],
  ['assetClass', '资产类别'],
  ['symbolAccount', '品种×账户'],
]
export const DEFAULT_VIEW: BookView = 'symbol'
export const viewName = (view: BookView): string => BOOK_VIEWS.find(([id]) => id === view)![1]
export const bookView = (value: unknown): BookView => BOOK_VIEWS.find(([id]) => id === value)?.[0] ?? DEFAULT_VIEW

/** 分组行一开始是展开还是折叠：品种视角盯总敞口，默认折叠；品种×账户是看分布，默认全展开。 */
export const startsExpanded = (view: BookView): boolean => view === 'symbolAccount'

/** 模拟账户的标：模拟盘（PAPER）与回放账户（SIM）。手工、导入、实盘账户没有。不可皮肤化（portfolio.md §3）。 */
export type SimTag = 'PAPER' | 'SIM'
const SIM_TAGS: Partial<Record<AccountSource, SimTag>> = { sim: 'PAPER', replay: 'SIM' }
export const SIM_TAG_HINT: Record<SimTag, string> = {
  PAPER: '模拟账户，不是实盘',
  SIM: '回放账户，用历史行情撮合，不是实盘',
}

/** 账户短码：按建立的先后 A、B、C…Z、AA、AB…（不用颜色，颜色留给联动组）。 */
export function accountCode(index: number): string {
  let code = ''
  let rest = index
  do {
    code = String.fromCharCode(65 + (rest % 26)) + code
    rest = Math.floor(rest / 26) - 1
  } while (rest >= 0)
  return code
}

export const NO_STRATEGY = '未归属'
export const NO_CLASS = '其他'

// ---- 叶行：一个账户的一个品种（对冲账户两条腿各一行） ----

export type BookAccount = { id: string; index: number; code: string; name: string; sim: SimTag | null }

export type BookLeaf = {
  id: string
  account: BookAccount
  instrument: string
  /** 有仓位（数量不是 0）。只有在途委托、还没成交的品种也有一行，held 是 false。 */
  held: boolean
  /** 有符号数量：多头正、空头负。 */
  qty: string
  /** 可卖量；没有交收规则时等于数量。 */
  avail: string
  /** 在途：已被接受、还没成交的委托的净数量（买正卖负），不含出场单。 */
  inflight: string
  flightOrders: number
  avgPrice: string | null
  last: string | null
  /** 价格写几位小数；不知道是 null。 */
  pricePlaces: number | null
  /** 盈亏、市值的币种。 */
  currency: string
  openPnl: string | null
  /** 市值（有符号，数量 × 价 × 合约乘数；币本位合约是基础币）；没有行情是 null。 */
  mv: string | null
  /** 期货、永续、反向合约的市值是名义值。 */
  notional: boolean
  /** 占同币种合计（绝对值）的比例；没有市值是 null。 */
  weight: number | null
  closedPnl: Money[]
  fees: Money[]
  strategy: string | null
  assetClass: string | null
}

const LIVE_STATES = ['working', 'partial']

/** 在途：按（账户，品种）把还在场上的委托的未成交量加成净数量。 */
export function inflightByPair(orders: readonly Order[]): Map<string, { net: Dec; count: number }> {
  const out = new Map<string, { net: Dec; count: number }>()
  for (const order of orders) {
    if (!LIVE_STATES.includes(order.state)) continue
    // 止盈、止损（保护单、括号单的出场腿）是二选一的条件单，共用同一份量：加进来会重复，也不是想改变敞口的意图。
    if (exitLegOf(order)) continue
    const left = dec(order.qty).minus(dec(order.filledQty))
    if (left.lte(0)) continue
    const key = pairKey(order.accountId, order.instrument)
    const entry = out.get(key) ?? { net: ZERO, count: 0 }
    out.set(key, { net: entry.net.plus(order.side === 'buy' ? left : left.negated()), count: entry.count + 1 })
  }
  return out
}
const pairKey = (accountId: string, instrument: string) => `${accountId}\u0000${instrument}`

export type BookInput = {
  positions: readonly PositionRow[]
  /** 还在场上的委托（挂单、部分成交）。 */
  liveOrders: readonly Order[]
  accounts: readonly Account[]
  specs: ReadonlyMap<string, InstrumentSpec>
  prices: Prices
  /** 品种目录里的资产类别 id；查不到是 null（归「其他」）。 */
  classOf: (instrument: string) => string | null
  /** 哪条策略开的仓；台账现在不记，没给就都归「未归属」。 */
  strategyOf?: (accountId: string, instrument: string) => string | null
  /** 可卖量（十进制字符串）；品种没有交收规则返回 null，可卖就等于持仓（决策记录 0019：规则跟着品种走，这里不认市场）。 */
  sellable?: (position: { accountId: string; instrument: string; qty: string }) => string | null
  /** 品种目录里的价格精度；查不到是 null，改取台账里最小价位的小数位。 */
  pricePlaces?: (instrument: string) => number | null
}

/** 最小价位的小数位（"0.01" → 2）；"0" 是不知道。 */
const tickPlaces = (spec: InstrumentSpec | undefined): number | null => {
  if (!spec) return null
  const tick = dec(spec.tickSize)
  return tick.gt(0) ? Math.max(0, tick.decimalPlaces() ?? 0) : null
}

function marketValue(qty: Dec, last: string, spec: InstrumentSpec): string | null {
  const size = qty.times(dec(spec.contractSize))
  const price = dec(last)
  if (spec.kind === 'inverse') return price.isZero() ? null : canon(size.div(price))
  return canon(size.times(price))
}
const isNotional = (spec: InstrumentSpec | undefined): boolean =>
  spec !== undefined && (spec.kind === 'linear' || spec.kind === 'inverse' || spec.kind === 'future')

/** 台账里的持仓与在途委托，变成叶行（权重已按币种算好）。 */
export function bookLeaves(input: BookInput): BookLeaf[] {
  const accounts = new Map<string, BookAccount>(
    input.accounts.map((account, index) => [
      account.id,
      { id: account.id, index, code: accountCode(index), name: account.name, sim: SIM_TAGS[account.source] ?? null },
    ]),
  )
  const flight = inflightByPair(input.liveOrders)
  const flightTaken = new Set<string>()
  const leaves: BookLeaf[] = []

  const base = (accountId: string, instrument: string, id: string) => {
    const account = accounts.get(accountId)
    if (!account) return null
    const spec = input.specs.get(instrument)
    const key = pairKey(accountId, instrument)
    // 在途按（账户，品种）算，对冲账户有两条腿时只挂在第一条上
    const pending = flightTaken.has(key) ? undefined : flight.get(key)
    flightTaken.add(key)
    return {
      spec,
      common: {
        id,
        account,
        instrument,
        last: input.prices.get(instrument) ?? null,
        pricePlaces: input.pricePlaces?.(instrument) ?? tickPlaces(spec),
        inflight: canon(pending?.net ?? ZERO),
        flightOrders: pending?.count ?? 0,
        currency: spec ? pnlCurrency(spec) : '',
        notional: isNotional(spec),
        strategy: input.strategyOf?.(accountId, instrument) ?? null,
        assetClass: input.classOf(instrument),
      },
    }
  }

  for (const position of input.positions) {
    if (position.lots.length === 0 || dec(position.qty).isZero()) continue
    const head = base(
      position.accountId,
      position.instrument,
      `${position.accountId}\u0000${position.instrument}\u0000${position.leg}`,
    )
    if (!head) continue
    const { spec, common } = head
    const pnl = positionOpenPnl(position, spec, input.prices)
    leaves.push({
      ...common,
      held: true,
      qty: position.qty,
      avail: input.sellable?.(position) ?? position.qty,
      avgPrice: position.avgPrice,
      openPnl: pnl?.amount ?? null,
      mv: spec && common.last !== null ? marketValue(dec(position.qty), common.last, spec) : null,
      weight: null,
      closedPnl: position.realizedPnl,
      fees: position.fees,
    })
  }
  // 只有在途委托、还没有仓位的品种也要看得见：那是已接受的 Plan
  for (const [key] of flight) {
    if (flightTaken.has(key)) continue
    const [accountId, instrument] = key.split('\u0000')
    const head = base(accountId, instrument, `${key}\u0000flight`)
    if (!head) continue
    leaves.push({
      ...head.common,
      held: false,
      qty: '0',
      avail: '0',
      avgPrice: null,
      openPnl: null,
      mv: null,
      weight: null,
      closedPnl: [],
      fees: [],
    })
  }

  // 权重：占同币种合计（绝对值）的比例。没有汇率，不跨币种求和（决策记录 0005）。
  const totals = new Map<string, Dec>()
  for (const leaf of leaves)
    if (leaf.mv !== null) totals.set(leaf.currency, (totals.get(leaf.currency) ?? ZERO).plus(dec(leaf.mv).abs()))
  return leaves.map((leaf) => {
    const total = totals.get(leaf.currency)
    return leaf.mv !== null && total && !total.isZero()
      ? { ...leaf, weight: dec(leaf.mv).abs().div(total).toNumber() }
      : leaf
  })
}

// ---- 显示行：分组行与叶行 ----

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
  sim: SimTag | 'mixed' | null
  /** 这一行对应单个品种（品种分组行、叶行），点它可以让联动的图换品种。 */
  instrument: string | null
  /** 有符号数量；非品种的分组行加不出有意义的总量，是 null。 */
  qty: string | null
  avail: string | null
  /** 持有的仓位数（叶行 1 或 0）。 */
  holdings: number
  inflight: string | null
  flightOrders: number
  avgPrice: string | null
  last: string | null
  /** 价格写几位小数；不知道是 null。 */
  pricePlaces: number | null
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
  /** 这行排在哪（没有指定排序时）。 */
  order: string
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
}

const sumOf = (values: readonly (Money | null)[]): Money[] | null => {
  const known = values.filter((money) => money !== null)
  return known.length === 0 ? null : sumMoney(known)
}
const moneyOf = (leaf: BookLeaf, amount: string | null): Money | null =>
  amount === null ? null : { currency: leaf.currency, amount }

const venueName = (instrument: string): string => parseSymbolRef(instrument).venue?.name ?? ''
const codeOf = (instrument: string): string => parseSymbolRef(instrument).code

const classLabel = (id: string | null): string => (id === null ? NO_CLASS : categoryName(id as AssetClass))

const instrumentCount = (leaves: readonly BookLeaf[]) => new Set(leaves.map((leaf) => leaf.instrument)).size
const accountCount = (leaves: readonly BookLeaf[]) => new Set(leaves.map((leaf) => leaf.account.id)).size

function simOf(leaves: readonly BookLeaf[]): BookRow['sim'] {
  const tags = new Set(leaves.map((leaf) => leaf.account.sim))
  if (tags.size === 1) return [...tags][0]
  return [...tags].some((tag) => tag !== null) ? 'mixed' : null
}

function notionalOf(leaves: readonly BookLeaf[]): BookRow['notional'] {
  const valued = leaves.filter((leaf) => leaf.mv !== null)
  if (valued.length === 0) return null
  const some = valued.filter((leaf) => leaf.notional).length
  return some === 0 ? null : some === valued.length ? 'all' : 'some'
}

/** 聚合：数量、市值、盈亏求和；均价按数量（绝对值）加权。同品种的叶行才有总量与均价。 */
function aggregate(leaves: readonly BookLeaf[], sameInstrument: boolean) {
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
  return {
    qty: sameInstrument ? sum((leaf) => leaf.qty) : null,
    avail: sameInstrument ? sum((leaf) => leaf.avail) : null,
    inflight: sameInstrument ? sum((leaf) => leaf.inflight) : null,
    avgPrice,
    last: sameInstrument ? (leaves[0]?.last ?? null) : null,
    pricePlaces: sameInstrument ? (leaves[0]?.pricePlaces ?? null) : null,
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
  }
}

function leafRow(leaf: BookLeaf, view: BookView, showCurrency: boolean): BookRow {
  const underSymbol = view === 'symbol' || view === 'symbolAccount'
  const underAccount = view === 'account'
  const own = {
    lead: underAccount ? null : leaf.account.code,
    leadHint: underAccount ? null : leaf.account.name,
    main: underSymbol ? leaf.account.name : codeOf(leaf.instrument),
    note: underSymbol ? '' : venueName(leaf.instrument),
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
    instrument: leaf.instrument,
    qty: leaf.qty,
    avail: leaf.avail,
    holdings: leaf.held ? 1 : 0,
    inflight: leaf.inflight,
    flightOrders: leaf.flightOrders,
    avgPrice: leaf.avgPrice,
    last: leaf.last,
    pricePlaces: leaf.pricePlaces,
    openPnl: money(leaf.openPnl),
    mv: money(leaf.mv),
    notional: leaf.mv !== null && leaf.notional ? 'all' : null,
    weight: leaf.weight,
    missing: leaf.held && leaf.mv === null ? 1 : 0,
    estimated: leaf.mv !== null || leaf.openPnl !== null,
    showCurrency,
    closedPnl: leaf.closedPnl,
    fees: leaf.fees,
    order: `${underSymbol ? String(leaf.account.index).padStart(6, '0') : codeOf(leaf.instrument)}\u0000${leaf.id}`,
  }
}

function groupRow(view: BookView, key: string, leaves: readonly BookLeaf[], showCurrency: boolean): BookRow {
  const first = leaves[0]
  const underSymbol = view === 'symbol' || view === 'symbolAccount'
  const total = aggregate(leaves, underSymbol)
  const titles =
    view === 'account'
      ? {
          lead: first.account.code,
          leadHint: first.account.name,
          main: first.account.name,
          note: '',
          count: `×${instrumentCount(leaves)} 品种`,
          order: String(first.account.index).padStart(6, '0'),
        }
      : view === 'strategy'
        ? {
            lead: null,
            leadHint: null,
            main: first.strategy ?? NO_STRATEGY,
            note: '',
            count: `×${accountCount(leaves)} 账户`,
            order: first.strategy === null ? '￿' : first.strategy,
          }
        : view === 'assetClass'
          ? {
              lead: null,
              leadHint: null,
              main: classLabel(first.assetClass),
              note: '',
              count: `×${instrumentCount(leaves)} 品种`,
              order: first.assetClass === null ? '￿' : classLabel(first.assetClass),
            }
          : {
              lead: null,
              leadHint: null,
              main: codeOf(first.instrument),
              note: venueName(first.instrument),
              count: `×${accountCount(leaves)} 账户`,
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
    instrument: underSymbol ? first.instrument : null,
    ...total,
    showCurrency,
  }
}

/** 台账 → 叶行 → 按视角聚合的树（还没排序、没展开）。 */
export function buildBook(input: BookInput, view: BookView): BookTree {
  const leaves = bookLeaves(input)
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
    const row = groupRow(view, key, members, showCurrency)
    const children = members.map((leaf) => leafRow(leaf, view, showCurrency)).sort(byOrder)
    return { row, children }
  })
  groups.sort((a, b) => byOrder(a.row, b.row))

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
  return { view, groups, totals, accounts }
}

const byOrder = (a: { order: string }, b: { order: string }): number =>
  a.order.localeCompare(b.order, 'zh-CN', { numeric: true })

// ---- 排序与展开 ----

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
    case 'openPnl':
      return first(row.openPnl)
    case 'mv':
      return first(row.mv)
    case 'weight':
      return row.weight ?? undefined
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
