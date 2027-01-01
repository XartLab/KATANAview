// SPDX-License-Identifier: AGPL-3.0-only
// 场所回报写入（#1459，规格 #1455）：交易所账户（OKX 模拟盘、将来的实盘）的账户、委托、成交、持仓对齐写进台账的唯一入口。
// 网关仍是台账唯一的写者（决策记录 0029）：服务里的账户管理器只把「交易所说了什么」交到这里，这里经网关占下的适配器写入口写；不碰下单。
//
// 做法照 NautilusTrader 的 execution reconciliation（交易所是真相，本地记录对齐它；本地缺的成交用「推断成交」补齐并标出来），
// 2026-11-07 读自 https://nautilustrader.io/docs/latest/concepts/live/ 的 Execution reconciliation 一节：
//   - 启动 / 首次同步时，用交易所给的委托状态报告、成交报告、持仓报告对本地记录；
//   - 持仓对不上时生成带合成成交号的推断成交，价格取交易所给的均价；
//   - 之后的持仓由真实成交推出，每次拿到新的持仓报告再比一次。
// 与 Nautilus 不同的地方：对不上的持仓之后不自动改（决策 2），只在账户上标「与交易所不符」，等人看。
// 例外是外部引擎的账户：引擎重连或漏过帧以后，服务带 realign 来，台账以引擎报的持仓为准补一笔（漏掉的平仓补不回真实成交）。
//
// 记账约定（#1459 决策 1–9）：
//   - 账户按 external.ref（okx:<uid>:<demo|live>）认，删连接再加回同一个 uid 是同一个账户；断开只标状态，不删记录。
//   - 持仓只由成交推出：首次同步时，交易所持仓与台账由成交算出的持仓之差，写成一笔 kind 为 opening 的成交（期初持仓的既有写法，
//     见 types.ts Trade.kind），成交号以 reconcile: 打头，备注说明是推断的。
//   - 双向持仓（hedge）模式的成交没有方向腿的信息，这一版不写成交与持仓对齐，只写账户与委托（见 report 的 hedge）。

import {
  canon,
  D,
  dayWindow,
  dec,
  localClock,
  type Clock,
  type Dec,
  exitLegOf,
  isMultiple,
  messageText,
  parseDec,
  venueReportedEquity,
  type DirectExchange,
  type Account,
  type AccountSnapshot,
  type AccountSource,
  type BitSnapshot,
  bitSnapshotFrom,
  type InstrumentSpec,
  type Ledger,
  type LedgerAction,
  type LedgerResult,
  type Logger,
  type Message,
  type Order,
  type ReconcileRun,
  type ReconcileRunInput,
  type Trade,
  type OrderState,
  type OrderType,
  type VenueBalances,
  type VenueFundingCursor,
  type VenueMeta,
  type VenuePosition,
} from '@katanaview/ledger'
import { clientOrderIdOf } from './client-order-id.ts'
import {
  auditAction,
  auditFills,
  auditKey,
  isUnfinished,
  isUnread,
  lostSpan,
  splitKey,
  type FillAudit,
} from './fill-audit.ts'

/** 交易所账户的身份：provider 与 ref 一起认账户（external）。 */
export type ExchangeIdentity = {
  provider: DirectExchange | 'qmt' | 'engine' | 'bit'
  /** okx:<uid>:<demo|live>（决策记录 0006）；A 股 QMT 是 qmt:<资金账号>（#1697）；外部引擎是 engine:<引擎账户>:<demo|live>。 */
  ref: string
  env: 'demo' | 'live'
  /** 台账里的账户名（语言中立：只含交易所名与账号）。 */
  name: string
  currency: string
}

/** 交易所报来的持仓：带符号的净数量（多为正、空为负），数量单位与委托、成交一致（OKX 永续是张）。 */
export type ReportedPosition = {
  instrument: string
  qty: string
  avgPrice: string | null
  /** 这个品种有几份仓位（全仓、逐仓），qty 是它们的净数：净数是零也不等于没有仓位。 */
  split?: true
}

export type ReportedOrder = {
  exchangeOrderId: string
  clientId: string | null
  /** 算法父单标识，普通子单仍以 exchangeOrderId 区分。 */
  algoId?: string
  algoClOrdId?: string
  instrument: string
  side: 'buy' | 'sell'
  type: OrderType
  tif: string | null
  state: OrderState
  qty: string
  price: string | null
  filledQty: string
  avgPrice: string | null
  createdAt: number
  /** 交易所最后一次更新这张委托的时刻；终态的委托据此记结束时间。 */
  updatedAt: number
  /** 不是 KATANA 下的（交易所 App、别的程序）：委托的 by 记成 external。 */
  external: boolean
  /** 只减仓；交易所没说是 undefined。 */
  reduceOnly?: boolean
  /** 外部引擎的策略下的（委托的 by 记成 strategy，备注是实例号）。 */
  strategy?: boolean
  /** 外部单的来源说明（A 股 QMT 是它的策略名）：记进委托的备注，委托表按它分组（#1697）。 */
  note?: string
}

export type ReportedFill = {
  /** 交易所的成交号（去重键：同一账户同一品种的同一个成交号只记一次）。 */
  execId: string
  exchangeOrderId: string | null
  /** 客户端委托号（我们下的单有，认领成交属于哪张台账委托用）。 */
  clientId?: string | null
  instrument: string
  side: 'buy' | 'sell'
  qty: string
  price: string
  time: number
  /** 手续费，交易所的符号（付出为负）；没有是 null。 */
  fee: { amount: string; currency: string } | null
  liquidity: 'maker' | 'taker' | null
}

/** 交易所报来的资金流水（资金费、转入转出等，#2030）：按交易所流水编号在账户内去重。 */
export type ReportedCashflow = {
  dedupeKey: string
  time: number
  kind: 'funding' | 'deposit' | 'withdraw'
  currency: string
  /** 带符号，进账（deposit / 收到资金费）为正、出账（withdraw / 付出资金费）为负。 */
  amount: string
  /** 资金费挂合约品种；转入转出不挂品种，传 null。 */
  instrument: string | null
  note?: string
}

/**
 * 交易所报来的账户余额与权益（#1660，照 NautilusTrader 的 AccountState：各币种可用、冻结、权益，加折美元总权益）。
 * 台账只存最新一份加时间戳，不存历史曲线。at 由写入口打（收到的时刻）。
 */
export type ReportedBalances = Omit<VenueBalances, 'at'>

export type VenueSnapshot = {
  /** BIT 只读快照。缺成本和成交号时不能从余额、持仓或委托反推成交。 */
  bit?: BitSnapshot
  orders: ReportedOrder[]
  fills: ReportedFill[]
  /** 资金费等交易所资金流水（#2030），按 dedupeKey 去重写入。 */
  cashflows?: readonly ReportedCashflow[]
  /** 交易所现在的全部持仓（没列出的品种就是空仓）。 */
  positions: ReportedPosition[]
  /** 同 VenueIncrement。 */
  books?: readonly VenuePosition[]
  /** 还有仓、但缺规格算不出数量的品种：不能当成空仓去补齐，只标不符。 */
  unsized?: readonly string[]
  /** 有认不出品种的仓位：这一份不能用来判断哪个品种是零。 */
  positionsUnsure?: true
  /** 账户层级的原值（OKX acctLv）；没读到是 null / 不给。 */
  level?: string | null
  /** 交易所报来的余额与权益；这一次没拿到是 null（台账里上一份留着）。 */
  balances: ReportedBalances | null
  /** 双向持仓模式：只写委托，不写成交与持仓对齐。 */
  hedge: boolean
  /**
   * 引擎重连或漏过帧以后：台账仓位跟它报的不一样就以它为准补一笔（只有外部引擎给，它是自己专用账户的网关）。
   * 交易所账户不给，对不上只标出来等人看。
   */
  realign?: boolean
  /** 这一轮读到的成交和读的范围：给了就在写完以后逐笔核对，结论记成一条对账记录（只记，不改成交）。 */
  audit?: FillAudit
  at: number
}

/** 从哪一刻起没核全；fills 是点了名还没入账的（auditKey）。 */
type UnreadMark = { from: number; fills: readonly string[] }

/**
 * 交易所里一张条件单（算法单）自己结束了（OKX 的 orders-algo 频道，#1702）：台账里按客户端委托号认出那张条件单，标成撤销或被拒。
 * 触发（effective）不在这里：触发出来的普通单的成交与状态走 orders 频道，按同一个客户端号认领。
 */
export type ReportedAlgo = {
  clientId: string
  algoId?: string
  /** triggered：触发了（只记「触发的是哪一边」，不写台账）；canceled、rejected：整项结束了。 */
  state: 'canceled' | 'rejected' | 'triggered' | 'active'
  at: number
  note?: string
  /** 触发的是止盈（tp）还是止损（sl）：OKX 同一项里带 tp 与 sl 的算法单触发时才有（actualSide）。 */
  side?: 'tp' | 'sl'
}

export type VenueIncrement = {
  /** 条件单结束的推送。 */
  algos?: ReportedAlgo[]
  orders: ReportedOrder[]
  fills: ReportedFill[]
  cashflows?: readonly ReportedCashflow[]
  /** 资金费分页同步进度（#2030）：和 cashflows 在同一事务落盘。cursor 传 null 表示这一轮翻完、清掉断点；checkedTo 只往前推。 */
  funding?: { checkedTo?: number; cursor?: VenueFundingCursor | null }
  /** 转入转出分页同步进度：和 cashflows 在同一事务落盘。cursor 传 null 表示这一轮翻完、清掉断点；checkedTo 只往前推；unread 标转账接口权限不足或暂不可读。 */
  transfer?: { checkedTo?: number; cursor?: VenueFundingCursor | null; unread?: boolean }
  hedge: boolean
  /** 余额推送：带上现在全部的余额（合并后的），不是只有变了的币种。 */
  balances?: ReportedBalances | null
  /** 持仓推送：带上现在全部的持仓，没列出来的就是零。unsized、positionsUnsure 同 VenueSnapshot，跟着它一起给。 */
  positions?: readonly ReportedPosition[]
  /** 跟 positions 同一刻的，同一个合约的全仓、逐仓各是一条；台账按净数对，这些给界面逐份列。 */
  books?: readonly VenuePosition[]
  unsized?: readonly string[]
  positionsUnsure?: true
}

export type VenueOutcome = {
  ok: boolean
  /** 新写进台账的成交（含对账补齐）、委托各几条。 */
  fills: number
  orders: number
  /** 因为台账不认识品种、数据不合法而没写的条数。 */
  dropped: number
}

/**
 * 首次同步的对账补齐：交易所持仓 theirs（空仓是 null）与台账由成交算出的净持仓 ours（带符号）之差。
 * 无差返回 null；否则返回要补的成交（方向、数量、价格）。价格取交易所给的均价；交易所已空仓而台账还有时，
 * 交易所不给价，取台账自己的均价（平仓不产生盈亏，是推断，成交备注里写明）。
 */
export function planReconcile(
  ours: { qty: string; avgPrice: string | null },
  theirs: { qty: string; avgPrice: string | null } | null,
): { side: 'buy' | 'sell'; qty: string; price: string } | null {
  const mine = dec(ours.qty)
  const exchange = theirs ? dec(theirs.qty) : dec('0')
  const delta = exchange.minus(mine)
  if (delta.isZero()) return null
  const price = exchange.isZero() ? ours.avgPrice : theirs?.avgPrice
  if (!price || !parseDec(price)?.gt(0)) return null
  return { side: delta.gt(0) ? 'buy' : 'sell', qty: canon(delta.abs()), price }
}

/** 成交核对的记录每个账户留几条：界面只用最新一条，多留的给排查用；对账记录全台账共用一个上限，不能让它一直攒。 */
const AUDITS_KEEP = 20

export type VenueReportsDeps = {
  ledger: Ledger
  /** 网关占下的 adapter:okx 写入口。 */
  write: (request: LedgerAction) => LedgerResult
  /** 第一次见到的品种会写规格：落盘失败要抛（同 saved），跟这一批一起回滚，不能当成不认识的品种丢掉成交。 */
  ensureSpec: (instrument: string) => InstrumentSpec | null
  transaction: <T>(run: () => T) => T
  now: () => number
  clock?: Clock
  log: Logger
  /**
   * 写完了（让界面跟上、做入账以后的动作）。changed、updated、siblingsClosed 都在事务提交以后调，不许往外抛：
   * 账已经入了，动作没做成由网关自己重试，不能连累这一批后面的成交。
   */
  changed: () => void
  /**
   * 现在调 changed 有没有事要做（要撤残留的止损、要发代管的腿……）。连着写几条回报时靠它断开：有事就先提交、先做，
   * 后面的回报等做完再写，跟一条一条写时在同一个地方做；没有事的才并进同一个事务。不给就每条各一个事务。
   * fills 是刚写的这一条带的成交；first 是这个事务的第一条（之前记着的仓位不能再用）。
   */
  followUp?: (fills: readonly ReportedFill[], first: boolean) => boolean
  /** 每个增量事务写完、changed 与 siblingsClosed 之后调。 */
  updated?: () => void
  /** 一对止盈止损里对侧的子单在台账里收掉了（写完以后才调）：网关据此让场所去撤交易所那边的算法单（OKX 同一项算法单触发后自己结束，场所不再发请求）。 */
  siblingsClosed?: (orders: Order[]) => void
  /**
   * 交易所把括号单的止盈止损挂成同一项算法单（OKX 的 attachAlgoOrds，tp 与 sl 在一项里，#2332）：
   * 两张子单共用一个客户端委托号，保护数量由交易所按成交量定。开着以后：触发出来的单按成交价认是哪一张，
   * 入场单成交多少，子单的数量就跟到多少。别的交易所（QMT）的子单各是各的单，不开。
   */
  nativeBracket?: boolean
}

/** 记着多少个算过的客户端号，满了清空重来。 */
const CLIENT_IDS_KEEP = 50_000

const sourceOf = (env: 'demo' | 'live'): AccountSource => (env === 'demo' ? 'sim' : 'live')

/**
 * 网关给括号单、保护单的出场单记的占位委托号（bracket:<入场单>、oco:<组首>；网关代管的括号单腿 held: / emul:<入场单>）：
 * 对账时不拿交易所的委托号盖掉，腿靠它找到入场单。
 */
const PLACEHOLDER = /^(bracket|oco|held|emul):/

export const terminal = (state: OrderState) => state !== 'working' && state !== 'partial'

/** 状态的先后：挂着 < 部分成交 < 终态。交易所回报只许往后走（规格 specs/order-reports）。 */
const stage = (state: OrderState) => (terminal(state) ? 2 : state === 'partial' ? 1 : 0)

function nativeSlice(order: Order | undefined): order is Order & { slice: NonNullable<Order['slice']> } {
  const kind = order?.slice?.method.kind
  return kind === 'twap' || kind === 'smart_iceberg' || kind === 'chase'
}

/** 父单的累计从子单加出来。重连快照可能只覆盖最近几张，不能回退已核实的父单成交；终态先到时仍补记迟到的成交。 */
function slicePatch(parent: Order, children: readonly Order[]) {
  let filled = dec('0')
  let value: Dec | null = dec('0')
  let endedAt = 0
  for (const child of children) {
    const qty = dec(child.filledQty)
    if (qty.isZero()) continue
    filled = filled.plus(qty)
    value = value && child.avgPrice ? value.plus(qty.times(child.avgPrice)) : null
    endedAt = Math.max(endedAt, child.endedAt ?? child.createdAt)
  }
  if (filled.isZero() || filled.lt(parent.filledQty) || filled.gt(parent.qty)) return null
  return {
    filledQty: canon(filled),
    avgPrice: value ? canon(value.div(filled)) : null,
    ...(terminal(parent.state)
      ? {}
      : filled.eq(parent.qty)
        ? { state: 'filled' as const, endedAt }
        : { state: 'partial' as const }),
  }
}

/** 括号单子单（出场腿，占位委托号 bracket:<入场单>）。 */
const isBracketLeg = (order: Order) => exitLegOf(order) !== null && (order.exchangeOrderId ?? '').startsWith('bracket:')

/** 同一张入场单挂出来的全部子单（含已结束的）。 */
const legsAround = (known: Order, orders: readonly Order[]): Order[] =>
  orders.filter((item) => item.exchangeOrderId === known.exchangeOrderId && isBracketLeg(item))

/**
 * 没有 actualSide 时的退路：按成交价离谁的触发价近认（止盈是限价、止损是触发价）。没有价格返回 null。
 * 价格是触发后的市价成交，有滑点，但止盈止损的触发价在入场价两侧、离得远，近的那个就是触发的那张（待模拟盘核对）。
 */
function legByPrice(group: readonly Order[], price: string | null): Order | null {
  const at = price === null ? null : parseDec(price)
  if (at === null) return null
  let best: { leg: Order; far: Dec } | null = null
  for (const leg of group) {
    const trigger = parseDec((exitLegOf(leg)?.leg === 'takeProfit' ? leg.price : leg.stopPrice) ?? '')
    if (trigger === null) continue
    const far = at.minus(trigger).abs()
    if (best === null || far.lt(best.far)) best = { leg, far }
  }
  return best?.leg ?? null
}

/** 落盘失败就抛：所在的事务整个回滚，不留下半批。校验没过的照旧返回结果，由调用方记日志。 */
export function saved(result: LedgerResult): LedgerResult {
  if (!result.ok && typeof result.message === 'object' && result.message.id === 'ledger.store.saveFailed')
    throw new Error(messageText(result.message))
  return result
}

export function createVenueReports(deps: VenueReportsDeps) {
  const { ledger, log } = deps
  const write = (request: LedgerAction): LedgerResult => saved(deps.write(request))

  // 共用一个客户端号的止盈止损（deps.nativeBracket）：触发的是哪一边，每个交易所委托号只认一次，委托回报与成交回报都跟这个结论走，
  // 不逐笔各认各的。sides：交易所说的触发边（OKX 的 actualSide，来自 orders-algo 推送，或服务层查 order-algo 得到的），键是账户 + 算法单的客户端号；
  // legClaims：委托号 → 认到的子单。
  // 认腿的次序是：推送里的 actualSide → 查 order-algo 得到的 actualSide → 按成交价。台账不许改已结束的委托（ledger.order.alreadyEnded），
  // 认错了没法事后改正；orders 与 orders-algo 又走两条连接、先后没有保证。所以服务层在把触发出来的单写进来之前，先用 unresolvedSides
  // 问出还没有 actualSide 的号，去查 order-algo，查到的以 triggered 先报进来；查不到才由这里按价格认（#2341）。
  // 两张表在子单组全部结束时清掉对应的键（prune）。
  const sides = new Map<string, 'tp' | 'sl'>()
  const legClaims = new Map<string, string>()

  /**
   * 触发出来的单（委托或成交）对应哪张子单。先看缓存的结论，再看 actualSide，拿不到才按成交价就近认。
   * 'unknown' 是认不出（没有 actualSide 也没有价格）；子单不成对（只有一张）原样返回。
   */
  function legFor(
    account: Account,
    known: Order,
    ref: { exchangeOrderId: string | null; clientId: string | null; price: string | null },
    all: readonly Order[],
  ): Order | 'unknown' {
    if (!isBracketLeg(known)) return known
    const group = legsAround(known, all)
    if (group.length < 2) return known
    const key = ref.exchangeOrderId ? `${account.id}|${ref.exchangeOrderId}` : null
    const cached = key ? legClaims.get(key) : undefined
    if (cached) return group.find((item) => item.id === cached) ?? known
    const side = ref.clientId ? sides.get(`${account.id}|${ref.clientId}`) : undefined
    const wanted = side === undefined ? undefined : side === 'tp' ? 'takeProfit' : 'stopLoss'
    // 委托先认完、成交后来才读到的：一组都结束了，成交是真成交了的那张的
    const filled = group.filter((item) => item.state === 'filled')
    const ended = filled.length === 1 && group.every((item) => terminal(item.state)) ? filled[0] : undefined
    const leg = group.find((item) => exitLegOf(item)?.leg === wanted) ?? ended ?? legByPrice(group, ref.price)
    if (!leg) return 'unknown'
    if (key) legClaims.set(key, leg.id)
    return leg
  }

  /**
   * 这批回报里还要问交易所「触发的是止盈还是止损」的算法单客户端号（括号单共用的那个）：触发出来的单认到的是成对的括号单子单，
   * 子单组还没结束，这个号还没有 actualSide，这个交易所委托号也还没认过腿。服务层据此去查 order-algo，查到的以 triggered 报回来（#2341）。
   */
  function unresolvedSides(
    identity: ExchangeIdentity,
    data: { orders: readonly ReportedOrder[]; fills: readonly ReportedFill[] },
  ): string[] {
    if (!deps.nativeBracket) return []
    const account = findAccount(identity)
    if (!account) return []
    const all = ordersOf(account.id)
    const known = new Set(all.flatMap((order) => (order.exchangeOrderId ? [order.exchangeOrderId] : [])))
    const byClient = new Map(all.map((order) => [clientIdOf(order.id), order]))
    const wanted = new Set<string>()
    for (const item of [...data.orders, ...data.fills]) {
      const { clientId, exchangeOrderId } = item
      // 跟 writeOrders 认领的条件一致：交易所委托号台账里还没有、客户端号指着我们的括号单子单
      if (!clientId || !exchangeOrderId || known.has(exchangeOrderId)) continue
      if (sides.has(`${account.id}|${clientId}`) || legClaims.has(`${account.id}|${exchangeOrderId}`)) continue
      const claimed = byClient.get(clientId)
      if (!claimed || !isBracketLeg(claimed)) continue
      const group = legsAround(claimed, all)
      if (group.length < 2 || group.every((order) => terminal(order.state))) continue
      wanted.add(clientId)
    }
    return [...wanted]
  }

  /** 子单组全部结束后，它的认腿结论不会再用到：删掉 sides 与 legClaims 里对应的键，两张表不随着用了多久一直长。 */
  function prune(account: Account) {
    if (sides.size === 0 && legClaims.size === 0) return
    const groups = new Map<string, Order[]>()
    for (const order of ordersOf(account.id))
      if (isBracketLeg(order))
        groups.set(order.exchangeOrderId!, [...(groups.get(order.exchangeOrderId!) ?? []), order])
    const prefix = `${account.id}|`
    for (const group of groups.values()) {
      if (!group.every((order) => terminal(order.state))) continue
      // 一组共用一个客户端号（止盈那张的，没有止盈是止损的）：各张的号都删一遍，不去猜是哪张
      for (const order of group) sides.delete(`${prefix}${clientIdOf(order.id)}`)
      const ids = new Set(group.map((order) => order.id))
      for (const [key, legId] of legClaims) if (key.startsWith(prefix) && ids.has(legId)) legClaims.delete(key)
    }
  }

  const accounts = () => ledger.queryAll({ kind: 'accounts' }) as Account[]
  const findAccount = (identity: ExchangeIdentity): Account | undefined =>
    accounts().find((item) => item.external?.provider === identity.provider && item.external.ref === identity.ref)
  const ordersOf = (accountId: string) => ledger.ordersView(accountId)
  /** 委托号换客户端号只看委托号本身：算过的记着，不在每条回报里把全部委托重算一遍。 */
  const knownClientIds = new Map<string, string>()
  const clientIdOf = (orderId: string): string => {
    const known = knownClientIds.get(orderId)
    if (known !== undefined) return known
    if (knownClientIds.size >= CLIENT_IDS_KEEP) knownClientIds.clear()
    const made = clientOrderIdOf(orderId)
    knownClientIds.set(orderId, made)
    return made
  }

  /** 找账户；没有就建（决策 3：按 external.ref 认，同一个 uid 永远是同一个账户）。 */
  function ensureAccount(identity: ExchangeIdentity, hedge: boolean, at: number): Account | null {
    const found = findAccount(identity)
    if (found) return found
    const created = write({
      type: 'account.create',
      name: identity.name,
      source: sourceOf(identity.env),
      currency: identity.currency,
      positionMode: hedge ? 'hedge' : 'netting',
      costMethod: 'fifo',
      external: { provider: identity.provider, ref: identity.ref },
    })
    if (!created.ok || !created.id) {
      log.warn('execution', `交易所账户没能建进台账：${created.ok ? '没有返回账户号' : messageText(created.message)}`)
      return null
    }
    const fresh = findAccount(identity)
    const fundingInit = identity.provider === 'okx' || identity.provider === 'binance' ? { fundingCheckedTo: 0 } : {}
    const transferInit =
      identity.provider === 'okx' || (identity.provider === 'binance' && identity.env === 'live')
        ? { transferCheckedTo: 0 }
        : {}
    if (fresh)
      setVenue(fresh, {
        link: 'disconnected',
        linkAt: at,
        baselined: false,
        hedge,
        mismatch: [],
        ...fundingInit,
        ...transferInit,
      })
    return findAccount(identity) ?? null
  }

  /**
   * 账户的仓位模式跟着交易所当前的持仓模式走（#407 第 5 条：双向持仓下每张单都要带 posSide，网关按账户的仓位模式判）。
   * 账户是验过密钥就建的（那时还不知道模式），连上读到配置才知道；已经有成交的账户台账不许改仓位模式，留着不动。
   */
  function syncMode(account: Account, hedge: boolean): Account {
    if ((account.positionMode === 'hedge') === hedge) return account
    if ((ledger.queryAll({ kind: 'trades', account: account.id }) as Trade[]).length > 0) return account
    const result = write({
      type: 'account.update',
      account: account.id,
      patch: { positionMode: hedge ? 'hedge' : 'netting' },
    })
    if (!result.ok) log.warn('execution', `交易所账户的仓位模式没写进去：${messageText(result.message)}`)
    return (
      findAccount({
        provider: account.external?.provider ?? 'okx',
        ref: account.external?.ref ?? '',
      } as ExchangeIdentity) ?? account
    )
  }

  const clock = deps.clock ?? localClock

  function setVenue(account: Account, venue: VenueMeta): boolean {
    const result = write({ type: 'account.update', account: account.id, patch: { venue } })
    if (!result.ok) log.warn('execution', `交易所账户的状态没写进去：${messageText(result.message)}`)
    return result.ok
  }

  function ensureDaySnapshot(account: Account, at: number) {
    if (account.venue?.link === 'disconnected') return
    const reading = venueReportedEquity(account)
    if (!reading) return
    const win = dayWindow(clock, at)
    if (reading.at < win.start || reading.at >= win.end) return
    const existing = ledger.queryAll({ kind: 'accountSnapshots', account: account.id }) as AccountSnapshot[]
    if (
      existing.some(
        (snap) =>
          snap.deletedAt === null &&
          snap.time >= win.start &&
          snap.time < win.end &&
          snap.currency === reading.currency,
      )
    )
      return
    write({
      type: 'snapshot.add',
      account: account.id,
      snapshots: [
        {
          time: reading.at,
          equity: reading.equity,
          wallet: reading.wallet,
          unrealized: reading.unrealized,
          currency: reading.currency,
          source: 'exchange',
          reason: 'day_roll',
        },
      ],
    })
  }

  const venueOf = (account: Account): VenueMeta =>
    account.venue ?? { link: 'disconnected', linkAt: 0, baselined: false, hedge: false, mismatch: [] }

  /**
   * 账户通道连上 / 断开（决策 4、9）：只标状态，记录原样留着。connected 没有账户就建；disconnected 没有账户就什么也不做。
   * 没同步过的连接不进台账（#1660：只验过密钥、还没连的，没有任何交易所给的数据，余额 0.00 是假的）：账户在第一次快照（snapshot）时建。
   */
  function link(identity: ExchangeIdentity, state: 'connected' | 'disconnected', hedge: boolean) {
    deps.transaction(() => {
      const at = deps.now()
      const found =
        state === 'disconnected' || identity.provider === 'bit'
          ? findAccount(identity)
          : ensureAccount(identity, hedge, at)
      if (!found) return
      if (state === 'disconnected') holding.delete(found.id)
      const account = state === 'connected' ? syncMode(found, hedge) : found
      const venue = venueOf(account)
      const nextHedge = state === 'connected' ? hedge : venue.hedge
      if (venue.link === state && account.venue && venue.hedge === nextHedge) return
      setVenue(account, { ...venue, link: state, linkAt: at, hedge: nextHedge })
    })
    deps.changed()
  }

  /** 服务（重新）启动：还没有人连上账户通道，所有交易所账户先标断开（上次留下的「已连」是过去的事）。 */
  function startup(provider?: ExchangeIdentity['provider']) {
    deps.transaction(() => {
      const at = deps.now()
      for (const account of accounts())
        if ((!provider || account.external?.provider === provider) && account.venue) {
          const venue = account.venue
          const live = venue.link !== 'disconnected'
          // 趁 linkAt 还没被这次启动盖掉，先把旧账户的起点定下来（只有 OKX 核对成交）
          const legacy = account.external?.provider === 'okx' && isLegacy(venue)
          // 旧版同步过的账户升级后只从上次核全时刻往后读资金费，不补升级前的历史资金费（#2030）
          const legacyFunding =
            (account.external?.provider === 'okx' || account.external?.provider === 'binance') &&
            venue.checkedTo !== undefined &&
            venue.fundingCheckedTo === undefined &&
            venue.fundingCursor === undefined
          if (live || legacy || legacyFunding)
            setVenue(account, {
              ...venue,
              ...(live ? { link: 'disconnected' as const, linkAt: at } : {}),
              ...(legacy ? { managedFrom: managedSince(account, venue) } : {}),
              ...(legacyFunding ? { fundingCheckedTo: venue.checkedTo } : {}),
            })
        }
    })
    deps.changed()
  }

  // ---- 委托 ----

  // 单条推送从最新委托往前找，与批量索引里同号取最后一张一致。成交不能归给算法父单。
  function lookupOrders(all: readonly Order[], count: number, fills: boolean) {
    const byExchange = new Map<string, Order>()
    const byClient = new Map<string, Order>()
    if (count > 1) {
      for (const order of all) {
        if (order.exchangeOrderId) byExchange.set(order.exchangeOrderId, order)
        if (fills && nativeSlice(order)) continue
        byClient.set(clientIdOf(order.id), order)
        if (nativeSlice(order) && order.clientId) byClient.set(order.clientId, order)
      }
    }
    function latest(matches: (order: Order) => boolean) {
      for (let i = all.length - 1; i >= 0; i--) {
        const order = all[i]!
        if (matches(order)) return order
      }
      return undefined
    }
    const exchange = (id: string) =>
      byExchange.get(id) ?? (count === 1 && id ? latest((order) => order.exchangeOrderId === id) : undefined)
    const client = (id: string) =>
      count > 1
        ? byClient.get(id)
        : latest((order) => {
            if (nativeSlice(order)) {
              if (fills) return false
              if (order.clientId === id) return true
            }
            return clientIdOf(order.id) === id
          })
    return { exchange, client, byExchange }
  }

  function writeOrders(account: Account, reported: readonly ReportedOrder[]) {
    if (reported.length === 0) return { written: 0, dropped: 0 }
    const all = ordersOf(account.id)
    const { exchange, client, byExchange } = lookupOrders(all, reported.length, false)
    const slices = new Set<string>()
    const adds: LedgerAction[] = []
    const updates: { id: string; patch: Record<string, unknown> }[] = []
    let dropped = 0
    // 同一批里可能有同号的几条，只取走得最远的那条，不然新单会记成两张
    const latest = new Map<string, ReportedOrder>()
    for (const [index, item] of reported.entries()) {
      // 成对的止盈止损共用一个占位号，不是同一张单
      if (PLACEHOLDER.test(item.exchangeOrderId)) {
        latest.set(`${item.exchangeOrderId}#${index}`, item)
        continue
      }
      const prior = latest.get(item.exchangeOrderId)
      if (prior && (stage(item.state) < stage(prior.state) || dec(item.filledQty).lt(prior.filledQty))) continue
      latest.set(item.exchangeOrderId, item)
    }
    for (const item of latest.values()) {
      if (!deps.ensureSpec(item.instrument)) {
        dropped += 1
        continue
      }
      const found = exchange(item.exchangeOrderId) ?? (item.clientId ? client(item.clientId) : undefined)
      // OKX 的子单没有自己的客户端号时报的是父单的号：那是归属，不是父单本身
      const claimed = nativeSlice(found) ? undefined : found
      const algo =
        (item.algoId ? exchange(item.algoId) : undefined) ??
        (item.algoClOrdId ? client(item.algoClOrdId) : undefined) ??
        found
      const parent = nativeSlice(algo) ? algo : undefined
      if (parent) {
        if (
          parent.instrument !== item.instrument ||
          parent.side !== item.side ||
          (item.algoId && parent.exchangeOrderId && parent.exchangeOrderId !== item.algoId)
        ) {
          dropped += 1
          continue
        }
        if (item.algoId && !parent.exchangeOrderId && !exchange(item.algoId)) {
          byExchange.set(item.algoId, parent)
          if (!terminal(parent.state)) updates.push({ id: parent.id, patch: { exchangeOrderId: item.algoId } })
        }
        slices.add(parent.id)
      }
      const parentId = parent?.id ?? claimed?.parentId
      if (parentId && claimed?.algoId) slices.add(parentId)
      // 止盈止损共用一个客户端号时：触发出来的单认到它真正对应的那张（actualSide，拿不到按成交价）
      let known: Order | undefined = claimed
      if (claimed && deps.nativeBracket && !exchange(item.exchangeOrderId)) {
        const leg = legFor(
          account,
          claimed,
          { exchangeOrderId: item.exchangeOrderId, clientId: item.clientId, price: item.avgPrice ?? item.price },
          all,
        )
        if (leg === 'unknown') {
          // 认不出触发的是哪一边：还没结果的先不写；零成交就结束了的（触发后没下成、被撤）没有再等的理由，这一项保护已经没了，整组子单收掉
          if (terminal(item.state) && dec(item.filledQty).isZero()) {
            const live = legsAround(claimed, all).filter((order) => !terminal(order.state))
            if (live.length > 0) {
              log.warn(
                'execution',
                `括号单触发出来的单（${item.exchangeOrderId}）零成交就结束了，认不出是止盈还是止损：整组止盈止损子单收掉`,
              )
              for (const order of live)
                updates.push({ id: order.id, patch: { state: 'canceled', endedAt: item.updatedAt } })
            }
          }
          continue
        }
        known = leg
      }
      if (!known) {
        adds.push({
          type: 'order.add',
          account: account.id,
          orders: [
            {
              instrument: item.instrument,
              side: item.side,
              type: item.type,
              tif: item.tif,
              qty: item.qty,
              price: item.price,
              state: item.state,
              filledQty: item.filledQty,
              avgPrice: item.avgPrice,
              createdAt: item.createdAt,
              endedAt: terminal(item.state) ? item.updatedAt : null,
              exchangeOrderId: item.exchangeOrderId,
              ...(item.algoId ? { algoId: item.algoId } : {}),
              ...(parent ? { parentId: parent.id } : {}),
              ...(item.clientId && item.clientId !== item.algoClOrdId ? { clientId: item.clientId } : {}),
              ...(item.reduceOnly || parent?.reduceOnly ? { reduceOnly: true } : {}),
              ...(item.external ? { by: 'external' as const } : item.strategy ? { by: 'strategy' as const } : {}),
              ...(item.note ? { comment: item.note } : {}),
            },
          ],
        })
        continue
      }
      if (terminal(known.state)) continue
      // 乱序到的旧回报、回执晚于推送、并发的旧快照：状态或成交量比台账里的还靠前，丢掉，不往回写（state-machines T3）
      if (stage(item.state) < stage(known.state) || dec(item.filledQty).lt(dec(known.filledQty))) continue
      const patch: Record<string, unknown> = {}
      // 认领：回执还没写进台账、或括号单的出场单还只有占位的委托号时，用交易所的委托号换上
      // （括号单的出场单留着 bracket: 占位：它指着入场单，撤入场单时靠它找到出场单；交易所那边的算法单靠 clOrdId 认）
      if (known.exchangeOrderId !== item.exchangeOrderId && !PLACEHOLDER.test(known.exchangeOrderId ?? ''))
        patch.exchangeOrderId = item.exchangeOrderId
      if (known.state !== item.state) patch.state = item.state
      // 旧版入账时没记的，这里补上
      if (item.reduceOnly && !known.reduceOnly && known.by === 'external') patch.reduceOnly = true
      // 被交易所废掉的单把理由写进备注（QMT 的废单理由，#1697）
      if (item.state === 'rejected' && item.note && known.comment !== item.note) patch.comment = item.note
      if (known.filledQty !== item.filledQty) patch.filledQty = item.filledQty
      if (known.avgPrice !== item.avgPrice) patch.avgPrice = item.avgPrice
      // 条件单触发出来的单数量单位可能是计价币（现货市价买），不拿它改台账里的基础币数量；成交数量以 filledQty 为准
      // 括号单的子单例外：触发出来的单的数量就是交易所实际保护的数量（子单的数量在入场单成交时已经跟着成交量走，这里以交易所回报为准）
      // 现货买方向的子单除外（止盈那张是限价型也一样）：现货市价买的 sz 可能是计价币数量，不拿来盖基础币数量，成交量只看 filledQty
      const leg = deps.nativeBracket === true && isBracketLeg(known)
      const quoteSized = leg && known.side === 'buy' && deps.ensureSpec(item.instrument)?.kind === 'spot'
      if (known.qty !== item.qty && !quoteSized && ((known.type !== 'stop' && known.type !== 'stop_limit') || leg))
        patch.qty = item.qty
      // 括号单子单的价格是它的触发价，触发出来的市价单没有价，不拿来盖掉（认是哪一张触发了还要用它）
      if (known.price !== item.price && !(deps.nativeBracket && isBracketLeg(known))) patch.price = item.price
      if (terminal(item.state)) patch.endedAt = item.updatedAt
      if (Object.keys(patch).length > 0) updates.push({ id: known.id, patch })
      // 触发出来的单零成交就结束了：这一项算法单已经用掉，对侧那张也不会再有保护，一起收掉
      if (deps.nativeBracket && isBracketLeg(known) && terminal(item.state) && dec(item.filledQty).isZero())
        for (const other of legsAround(known, all))
          if (other.id !== known.id && !terminal(other.state))
            updates.push({ id: other.id, patch: { state: 'canceled', endedAt: item.updatedAt } })
      // 入场单成交了多少，随单挂的止盈止损保护的就是多少（OKX 按成交量挂，不按原委托量，#2332）：子单的数量跟到成交量。
      // 一手都没成交时子单还只是预定的保护，数量留着原委托量；已经结束的子单不动
      if (deps.nativeBracket && known.filledQty !== item.filledQty && dec(item.filledQty).gt(0))
        for (const leg of all)
          if (
            leg.exchangeOrderId === `bracket:${known.id}` &&
            isBracketLeg(leg) &&
            !terminal(leg.state) &&
            leg.qty !== item.filledQty &&
            dec(item.filledQty).gte(dec(leg.filledQty))
          )
            updates.push({ id: leg.id, patch: { qty: item.filledQty } })
      // 入场单一手没成交就结束了（急停、平仓时直接撤的，或在交易所网页上撤的）：随单挂的止盈止损交易所不会再单独报，跟着收掉
      if (deps.nativeBracket && terminal(item.state) && dec(item.filledQty).isZero())
        for (const leg of all)
          if (leg.exchangeOrderId === `bracket:${known.id}` && isBracketLeg(leg) && !terminal(leg.state))
            updates.push({ id: leg.id, patch: { state: 'canceled', endedAt: item.updatedAt } })
    }
    let written = 0
    for (const add of adds) {
      const result = write(add)
      if (result.ok) written += 1
      else {
        dropped += 1
        log.warn('execution', `交易所的委托没写进台账：${messageText(result.message)}`)
      }
    }
    for (const update of updates) {
      const result = write({ type: 'order.update', updates: [update] } as LedgerAction)
      if (result.ok) written += 1
      else log.warn('execution', `交易所的委托更新没写进台账：${messageText(result.message)}`)
    }
    for (const id of slices) claimSlice(account, id)
    return { written, dropped }
  }

  // ---- 成交 ----

  /** 把这张算法单的子单挂到父单名下，再按子单更新父单。子单可能比父单的回执先到，那时还没有 parentId。 */
  function claimSlice(account: Account, id: string) {
    const all = ordersOf(account.id)
    const parent = all.find((order) => order.id === id)
    if (!nativeSlice(parent)) return
    const children = all.filter(
      (order) =>
        order.parentId === id ||
        (!order.parentId &&
          !order.slice &&
          order.origin === 'adapter:okx' &&
          !!order.algoId &&
          order.algoId === parent.exchangeOrderId &&
          order.instrument === parent.instrument &&
          order.side === parent.side),
    )
    const patch = slicePatch(
      parent,
      children.filter((child) => child.algoId),
    )
    const updates = [
      ...children.filter((child) => !child.parentId).map((child) => ({ id: child.id, patch: { parentId: id } })),
      ...(patch ? [{ id, patch }] : []),
    ]
    if (!updates.length) return
    const result = write({ type: 'order.update', updates } as LedgerAction)
    if (!result.ok) throw new Error(messageText(result.message))
  }

  // REST 成交只给 ordId。先按成交号入账，普通委托回报给出父单后只补归属，不重记持仓。
  const unclaimed = new Map<string, Map<string, Set<string>>>()

  function writeFills(
    account: Account,
    reported: readonly ReportedFill[],
  ): { written: number; dropped: number; rejected: Map<string, Message> } {
    const rejected = new Map<string, Message>()
    const pending = unclaimed.get(account.id) ?? new Map<string, Set<string>>()
    if (reported.length === 0 && pending.size === 0) return { written: 0, dropped: 0, rejected }
    const all = ordersOf(account.id)
    const { exchange, client } = lookupOrders(all, reported.length + pending.size, true)
    const claim = (parent: Order, instrument: string, execId: string) => {
      const trade = ledger.tradeByExec(account.id, instrument, execId)
      if (!trade || trade.orderId || trade.instrument !== parent.instrument || trade.side !== parent.side) return
      const result = write({ type: 'trade.update', id: trade.id, patch: { orderId: parent.id } })
      if (!result.ok) log.warn('execution', `成交归属没写进台账：${messageText(result.message)}`)
    }
    for (const [ordId, keys] of pending) {
      const parent = exchange(ordId)
      if (!parent) continue
      if (parent.algoId) for (const key of keys) claim(parent, ...splitKey(key))
      pending.delete(ordId)
    }
    // 止盈止损共用一个客户端号时，跟着委托回报的结论走（同一个交易所委托号只认一次）；成交先到就在这里认并记下
    const claimedBy = (item: ReportedFill): Order | undefined => {
      const leg = item.clientId ? client(item.clientId) : undefined
      if (!leg || !deps.nativeBracket) return leg
      const found = legFor(
        account,
        leg,
        { exchangeOrderId: item.exchangeOrderId, clientId: item.clientId ?? null, price: item.price },
        all,
      )
      return found === 'unknown' ? leg : found
    }
    let written = 0
    let dropped = 0
    const sorted = [...reported].sort((a, b) => a.time - b.time)
    for (const item of sorted) {
      if (!deps.ensureSpec(item.instrument)) {
        dropped += 1
        continue
      }
      const fee = item.fee && !parseDec(item.fee.amount)?.isZero() ? item.fee : null
      const parent = (item.exchangeOrderId ? exchange(item.exchangeOrderId) : undefined) ?? claimedBy(item)
      const orderId = parent?.id ?? null
      const result = write({
        type: 'trade.add',
        account: account.id,
        trades: [
          {
            instrument: item.instrument,
            side: item.side,
            qty: item.qty,
            price: item.price,
            time: item.time,
            execId: item.execId,
            orderId,
            // 交易所的符号是付出为负；台账的符号是扣费为正、返佣为负
            fees: fee ? [{ kind: 'commission', amount: canon(dec(fee.amount).negated()), currency: fee.currency }] : [],
            liquidity: item.liquidity,
          },
        ],
      })
      // 重复的成交（同一个成交号再报一次）台账回「全部是重复的」且 ok；真的写不进去才算丢
      if (!result.ok) {
        dropped += 1
        if (result.message) rejected.set(auditKey(item), result.message)
        log.warn('execution', `交易所的成交没写进台账：${messageText(result.message)}`)
        continue
      }
      const added = (result.added ?? 0) > 0
      if (added) written += 1
      if (parent?.algoId && !added) claim(parent, item.instrument, item.execId)
      else if (
        !orderId &&
        item.exchangeOrderId &&
        account.external?.provider === 'okx' &&
        all.some(
          (order) =>
            nativeSlice(order) &&
            order.instrument === item.instrument &&
            order.side === item.side &&
            (!order.endedAt || item.time <= order.endedAt) &&
            item.time >= order.createdAt,
        )
      ) {
        const keys = pending.get(item.exchangeOrderId) ?? new Set<string>()
        keys.add(auditKey(item))
        pending.set(item.exchangeOrderId, keys)
      }
    }
    if (pending.size) unclaimed.set(account.id, pending)
    else unclaimed.delete(account.id)
    return { written, dropped, rejected }
  }

  // ---- 持仓对齐 ----

  /** 台账由成交算出的净持仓（带符号）；没有持仓的品种不在。 */
  function derivedNet(account: Account): Map<string, { qty: string; avgPrice: string | null }> {
    const out = new Map<string, { qty: string; avgPrice: string | null }>()
    for (const row of ledger.derive().positions(account.id)) {
      // 现货在交易所只有余额、没有持仓（OKX 现货模式；Nautilus 的现金账户也不跟场所对持仓）：不对账、不标不符（#407 跟进）
      if (deps.ensureSpec(row.instrument)?.kind === 'spot') continue
      let signed = dec('0')
      for (const lot of row.lots) signed = lot.direction === 'long' ? signed.plus(lot.qty) : signed.minus(lot.qty)
      if (!signed.isZero()) out.set(row.instrument, { qty: canon(signed), avgPrice: row.avgPrice })
    }
    return out
  }

  /**
   * 括号单的止盈止损是一对 OCO：一张成交了，另一张作废。交易所侧（OKX 的 attachAlgoOrds，tp 与 sl 在同一项里）触发后整项结束（待模拟盘核对），
   * 这里把台账里对侧还挂着的子单也收掉（交易所自己成对的才先收），并交回给调用方去确认交易所那边也撤了（撤不到只记日志，以交易所的实际委托为准）。
   * 子单靠网关记的占位委托号成对（bracket:<入场单>、oco:<组首>）。
   */
  function closeSiblings(account: Account): Order[] {
    const groups = new Map<string, Order[]>()
    for (const order of ordersOf(account.id)) {
      const id = order.exchangeOrderId ?? ''
      if (!PLACEHOLDER.test(id)) continue
      groups.set(id, [...(groups.get(id) ?? []), order])
    }
    const closed: Order[] = []
    for (const group of groups.values()) {
      // 交易所自己挂成一项的括号单（nativeBracket）：任何一张有了成交（成交中或已结束）这一项就用掉了，对侧收掉；
      // 成交中的那张自己不收。其余的组：一张 filled 才收对侧
      const native = deps.nativeBracket === true && group.every(isBracketLeg)
      const traded = (order: Order) => dec(order.filledQty).gt(0)
      if (!group.some((order) => (native ? traded(order) : order.state === 'filled'))) continue
      const live = group.filter((order) => !terminal(order.state) && !(native && traded(order)))
      if (live.length === 0) continue
      // 交易所没成对的，另一边还真挂着：撤成了由回报来记，这里先记「已撤」的话撤单丢了就没人管了（#3620）
      if (!native) {
        closed.push(...live)
        continue
      }
      const at = deps.now()
      const result = write({
        type: 'order.update',
        updates: live.map((order) => ({
          id: order.id,
          // 不改备注：备注里是「止盈 / 止损」的标记（exitLegOf 靠它认出出场单）
          patch: { state: 'canceled', endedAt: at },
        })),
      })
      if (result.ok) closed.push(...live)
      else log.warn('execution', `止盈止损的对侧没收掉：${messageText(result.message)}`)
    }
    return closed
  }

  /** 价格取整到最小价位（交易所的均价不一定是最小价位的整数倍，台账按品种规格校验）。 */
  function onTick(instrument: string, price: string): { price: string; rounded: boolean } {
    const spec = deps.ensureSpec(instrument)
    const tick = spec ? parseDec(spec.tickSize) : null
    const value = parseDec(price)
    if (!tick || tick.isZero() || !value || isMultiple(value, tick)) return { price, rounded: false }
    return { price: canon(value.div(tick).integerValue(D.ROUND_HALF_UP).times(tick)), rounded: true }
  }

  function align(
    account: Account,
    positions: readonly ReportedPosition[],
    mode: 'first' | 'realign' | 'check',
    at: number,
    earliest: number,
    unsized: readonly string[],
  ): { fills: number; mismatch: VenueMeta['mismatch'] } {
    const theirs = new Map<string, ReportedPosition>()
    const unknown = new Set(unsized)
    for (const position of positions) {
      const spec = deps.ensureSpec(position.instrument)
      if (!spec) unknown.add(position.instrument)
      // 现货不对账（同 derivedNet）：台账那边不列它，这边也列就会每次对齐都多补一笔
      else if (spec.kind !== 'spot') theirs.set(position.instrument, position)
    }
    let written = 0
    if (mode !== 'check') {
      const ours = derivedNet(account)
      for (const instrument of new Set([...ours.keys(), ...theirs.keys()])) {
        if (unknown.has(instrument)) continue
        const plan = planReconcile(ours.get(instrument) ?? { qty: '0', avgPrice: null }, theirs.get(instrument) ?? null)
        if (!plan) continue
        const fitted = onTick(instrument, plan.price)
        const result = write({
          type: 'trade.add',
          account: account.id,
          trades: [
            {
              instrument,
              kind: 'opening',
              side: plan.side,
              qty: plan.qty,
              price: fitted.price,
              // 首次：排在这次同步拿到的所有真实成交之前，持仓由「补齐 + 成交」推出；重新对齐：漏掉的成交不知道时刻，记在发现的这一刻
              time: mode === 'first' ? Math.max(1, Math.min(earliest, at) - 1) : at,
              execId: `reconcile:${at}`,
              // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 成交备注是存档文字，不随界面语言变
              note: `对账补齐（推断成交）：${mode === 'first' ? '首次同步时交易所持仓与台账不一致，按交易所持仓补齐' : '漏收了引擎的成交，按引擎报的持仓补齐'}${fitted.rounded ? '；均价按最小价位取整' : ''}`,
            },
          ],
        })
        if (result.ok) written += 1
        else log.warn('execution', `对账补齐没写进台账：${messageText(result.message)}`)
      }
    }
    // 比一次：不符的只标出来，不自动改（决策 2）
    const after = derivedNet(account)
    const mismatch: VenueMeta['mismatch'] = []
    for (const instrument of [...new Set([...after.keys(), ...theirs.keys(), ...unknown])].sort()) {
      const mine = after.get(instrument)?.qty ?? '0'
      const exchange = theirs.get(instrument)?.qty ?? '0'
      if (unknown.has(instrument) || !dec(mine).eq(dec(exchange)))
        mismatch.push({ instrument, ours: mine, theirs: canon(dec(exchange)) })
    }
    return { fills: written, mismatch }
  }

  /** 新报来的余额换掉旧的（只存最新一份）；这次没报就留着旧的。 */
  function balancesOf(venue: VenueMeta, reported: ReportedBalances | null | undefined, at: number) {
    if (reported) return { balances: { at, ...reported } }
    return venue.balances ? { balances: venue.balances } : {}
  }

  /** 这个账户的成交核对记录，新的在前。 */
  const auditsOf = (account: string): ReconcileRun[] =>
    (ledger.queryAll({ kind: 'reconcileRuns', account, order: 'desc' }) as ReconcileRun[]).filter(
      (run) => run.layer === 'trades',
    )

  /** 交易所现在报着仓位的合约，一个账户一份：连上以后的快照给一整份，之后跟着持仓推送换；断开就没有了。null 是这份里有认不出品种的。 */
  const holding = new Map<
    string,
    { sized: ReadonlySet<string>; unsized: ReadonlySet<string>; split: ReadonlySet<string> } | null
  >()
  const hold = (account: Account, data: Pick<VenueIncrement, 'positions' | 'unsized' | 'positionsUnsure'>) =>
    holding.set(
      account.id,
      data.positionsUnsure
        ? null
        : {
            sized: new Set(
              data.positions?.filter((item) => item.split || !dec(item.qty).isZero()).map((item) => item.instrument),
            ),
            split: new Set(data.positions?.filter((item) => item.split).map((item) => item.instrument)),
            unsized: new Set(data.unsized),
          },
    )
  /** 这次连上以后，交易所报的这个合约的仓位：zero 是零；held 有；unsure 说不准（有但算不出数量，或有认不出品种的）；没报过是 null。 */
  function exchangePosition(accountId: string, instrument: string): 'zero' | 'held' | 'unsure' | null {
    const now = holding.get(accountId)
    if (now === undefined) return null
    if (now === null || now.unsized.has(instrument)) return 'unsure'
    return now.sized.has(instrument) ? 'held' : 'zero'
  }

  /**
   * 旧版同步过、没记「从哪一刻开始管」的账户，缺口从哪里算起：最近一笔从交易所收来的成交；没有就是最近一次断开（上次异常停机没记断开的，
   * 从连上那一刻算）；都没有就从建账户算。往早里算，宁可多写一段没核。
   */
  function managedSince(account: Account, venue: VenueMeta): number {
    const trades = ledger.queryAll({ kind: 'trades', account: account.id }) as Trade[]
    const last = trades.reduce((most, item) => (item.kind === 'fill' ? Math.max(most, item.time) : most), 0)
    return last || venue.linkAt || account.createdAt
  }
  const isLegacy = (venue: VenueMeta) =>
    venue.baselined && venue.managedFrom === undefined && venue.checkedTo === undefined

  /** 期初仓位推断在哪一刻：这一刻和更早的成交已经算在里面。第一次同步定下来，以后不变；没有这条界线是 0。 */
  function baseOf(account: Account, venue: VenueMeta, audit: FillAudit | undefined): number | undefined {
    if (venue.baseAt !== undefined || !audit) return venue.baseAt
    // 读到的最早那一毫秒可能还有几笔没读到，整个算进期初
    if (!venue.baselined) return audit.gaps.some((gap) => gap.kind === 'truncated') ? audit.from - 1 : 0
    // 以前同步的账户没记过：台账里最早那笔就是当时读到的头，只查这一次
    const times = (ledger.queryAll({ kind: 'trades', account: account.id }) as Trade[]).map((trade) => trade.time)
    return times.reduce((least, time) => Math.min(least, time), times[0] ?? 0)
  }

  /** 台账里记在一张交易所委托名下的成交量；整份只在真有委托对不上时才扫一遍。 */
  function bookedOf(account: Account) {
    let trades: Map<string, Trade[]> | null = null
    const load = () => {
      const exchangeId = new Map(
        (ledger.queryAll({ kind: 'orders', account: account.id }) as Order[]).map((o) => [o.id, o.exchangeOrderId]),
      )
      const loaded = new Map<string, Trade[]>()
      for (const id of exchangeId.values()) if (id) loaded.set(id, [])
      for (const trade of ledger.queryAll({ kind: 'trades', account: account.id }) as Trade[])
        loaded.get(exchangeId.get(trade.orderId ?? '') ?? '')?.push(trade)
      return loaded
    }
    return (exchangeOrderId: string, read: ReadonlySet<string>) =>
      (trades ??= load())
        .get(exchangeOrderId)
        ?.filter(
          (trade) => !trade.execId || !read.has(auditKey({ instrument: trade.instrument, execId: trade.execId })),
        )
        .reduce((sum, trade) => sum.plus(trade.qty), dec('0')) ?? null
  }

  const unreadOf = (run: ReconcileRun | undefined) => run?.gaps?.find((gap) => gap.kind === 'unread')

  /** 记下成交从哪一刻起没读全，跟以前没补齐的并在一起。 */
  function writeUnread(account: Account, mark: UnreadMark, at: number) {
    const last = auditsOf(account.id)[0]
    const before = unreadOf(last)
    const fills = [...new Set([...(before?.fills ?? []), ...mark.fills])]
    const from = Math.max(1, Math.min(before?.from ?? mark.from, mark.from))
    if (last && isUnfinished(last)) write({ type: 'reconcile.delete', ids: [last.id] })
    const result = write(
      auditAction(account.id, {
        from: Math.min(from, at),
        to: at,
        layer: 'trades',
        status: 'incomplete',
        counts: { ours: 0, theirs: 0, matched: 0 },
        diffs: last?.diffs ?? [],
        gaps: [{ kind: 'unread', count: fills.length, from, ...(fills.length > 0 ? { fills } : {}) }],
        added: 0,
        at,
        endpoint: last?.endpoint ?? 'trade/fills',
      }),
    )
    if (!result.ok) throw new Error(messageText(result.message))
  }

  /**
   * 连上以后、别的都还没写以前先调：记下从已核全的那一刻起没核全。擦掉它只有 writeAudit 那一条路，跟推进时刻在同一个事务里，
   * 所以中途溢出、关服务、进程没了、断电都不用再补写。没定过期初的不用写：下次还会从头定。
   */
  function begin(identity: ExchangeIdentity, hedge: boolean, at: number) {
    deps.transaction(() => {
      const account = findAccount(identity)
      if (!account || hedge) return
      const venue = venueOf(account)
      if (!venue.baselined || unreadOf(auditsOf(account.id)[0])) return
      writeUnread(
        account,
        { from: venue.checkedTo ?? venue.managedFrom ?? managedSince(account, venue), fills: [] },
        at,
      )
    })
    deps.changed()
  }

  /** 读成交以前先问：核全到哪一刻、定没定过期初、还有没有没读回来的，keys 里哪几笔已经入账。台账里没有这个账户是 null。 */
  function fillsState(identity: ExchangeIdentity, keys: readonly string[] = []) {
    const account = findAccount(identity)
    if (!account) return null
    const orders = ordersOf(account.id)
    const names = (list: readonly Order[]) => [...new Set(list.map((order) => order.instrument))]
    return {
      instruments: {
        live: names(orders.filter((order) => !terminal(order.state))),
        all: names(orders),
        // held: 是网关代管、还没发给交易所的
        open: orders
          .filter((order) => !terminal(order.state) && !order.exchangeOrderId?.startsWith('held:'))
          .map((order) => ({ clientId: order.by === 'external' ? '' : clientIdOf(order.id), order })),
      },
      checkedTo: account.venue?.checkedTo ?? null,
      fundingCheckedTo: account.venue?.fundingCheckedTo ?? null,
      fundingCursor: account.venue?.fundingCursor ?? null,
      transferCheckedTo: account.venue?.transferCheckedTo ?? null,
      transferCursor: account.venue?.transferCursor ?? null,
      baselined: account.venue?.baselined === true,
      unread: isUnread(auditsOf(account.id)[0]),
      booked: keys.filter((key) => ledger.tradeByExec(account.id, ...splitKey(key)) !== null),
    }
  }

  /** 写下这一轮的核对结果；读全了（有没有差异都算）才把「已核全到」往前推。 */
  function writeAudit(identity: ExchangeIdentity, audit: FillAudit, run: ReconcileRunInput, past: ReconcileRun[]) {
    const account = findAccount(identity)
    if (!account) return
    // 写着哪一段再也核不了的留着：每 3 天最多一条，攒不起来
    const old = past.slice(AUDITS_KEEP - 1).filter((item) => !lostSpan(item))
    if (past[0] && isUnfinished(past[0]) && !old.includes(past[0])) old.push(past[0])
    if (old.length > 0) write({ type: 'reconcile.delete', ids: old.map((item) => item.id) })
    const result = write(auditAction(account.id, run))
    if (!result.ok) return log.warn('execution', `核对结果没写进台账：${messageText(result.message)}`)
    const venue = venueOf(account)
    const lost = lostSpan(run)
    // 除了再也核不了的那段，别的都核全了；没核全但有那一段时，推到那段的末尾，只写这一次
    const owed = (run.gaps ?? []).find((gap) => gap.kind === 'unread')
    const whole = (run.gaps ?? []).every((gap) => gap === lost)
    const next = whole && !owed ? audit.mark : (lost?.to ?? 0)
    if (next > (venue.checkedTo ?? 0)) setVenue(account, { ...venue, checkedTo: next })
  }

  // ---- 对外 ----

  /** 整体快照（连上、重连对账后）：委托、成交、持仓对齐一起写，一个事务。 */
  function snapshot(identity: ExchangeIdentity, data: VenueSnapshot): VenueOutcome {
    const outcome: VenueOutcome = { ok: false, fills: 0, orders: 0, dropped: 0 }
    // BIT 只写账户的原始快照。不记委托事件、成交或对账补齐，也不碰挂单与保护单。
    if (identity.provider === 'bit') {
      const bit = bitSnapshotFrom(data.bit)
      if (!bit || bit.at !== data.at || identity.env !== 'live') return outcome
      deps.transaction(() => {
        const account = ensureAccount(identity, false, bit.at)
        if (!account) return
        const venue = venueOf(account)
        if (venue.bit && venue.bit.at > bit.at) return
        outcome.ok = setVenue(account, {
          ...venue,
          bit,
          link: 'connected',
          linkAt: venue.link === 'connected' ? venue.linkAt : bit.at,
        })
        if (outcome.ok) ensureDaySnapshot(findAccount(identity) ?? account, bit.at)
      })
      if (outcome.ok) deps.changed()
      return outcome
    }
    if (data.bit) return outcome
    const siblings: Order[] = []
    let held: Account | undefined
    deps.transaction(() => {
      const ensured = ensureAccount(identity, data.hedge, data.at)
      if (!ensured) return
      const account = syncMode(ensured, data.hedge)
      const venue = venueOf(account)
      const managedFrom =
        venue.managedFrom ??
        (!venue.baselined
          ? (data.audit?.mark ?? data.at)
          : data.audit && isLegacy(venue)
            ? managedSince(account, venue)
            : undefined)
      held = account
      // 第一次同步有合约成交读不出来：它可能已经在交易所的仓位里，这时补期初，读出来以后就算了两遍。等读得出那一轮再定
      const owed = data.audit ? [...(unreadOf(auditsOf(account.id)[0])?.fills ?? []), ...(data.audit.heard ?? [])] : []
      const read = new Set(owed.length > 0 ? data.audit?.fills.map(auditKey) : [])
      const deferred =
        !venue.baselined &&
        (data.audit?.openingUnsure === true ||
          owed.some((key) => !read.has(key) && !ledger.tradeByExec(account.id, ...splitKey(key))))
      const baseAt = deferred ? undefined : baseOf(account, venue, data.audit)
      const reported = data.fills.filter((fill) => fill.time > (baseAt ?? 0))
      const orders = writeOrders(account, data.orders)
      outcome.orders = orders.written
      outcome.dropped += orders.dropped
      const cashflows = writeCashflows(account, data.cashflows ?? [])
      outcome.dropped += cashflows.dropped
      let mismatch = venue.mismatch
      let rejected: ReadonlyMap<string, Message> = new Map()
      let added = 0
      if (!data.hedge) {
        const fills = writeFills(account, reported)
        rejected = fills.rejected
        added = fills.written
        outcome.fills = fills.written
        outcome.dropped += fills.dropped
        const earliest = reported.reduce((least, item) => Math.min(least, item.time), data.at)
        const aligned = align(
          account,
          data.positions,
          !venue.baselined && !deferred
            ? 'first'
            : data.realign && identity.provider === 'engine'
              ? 'realign'
              : 'check',
          data.at,
          earliest,
          data.unsized ?? [],
        )
        outcome.fills += aligned.fills
        mismatch = aligned.mismatch
      }
      const fresh = findAccount(identity) ?? account
      setVenue(fresh, {
        link: 'connected',
        linkAt: venue.link === 'connected' ? venue.linkAt : data.at,
        baselined: venue.baselined || (!data.hedge && !deferred),
        hedge: data.hedge,
        mismatch,
        ...balancesOf(venue, data.balances, data.at),
        ...(data.books ? { positions: [...data.books] } : venue.positions ? { positions: venue.positions } : {}),
        ...(data.level ? { level: data.level } : venue.level ? { level: venue.level } : {}),
        ...(venue.checkedTo === undefined ? {} : { checkedTo: venue.checkedTo }),
        ...(venue.fundingCheckedTo === undefined ? {} : { fundingCheckedTo: venue.fundingCheckedTo }),
        ...(venue.fundingCursor === undefined ? {} : { fundingCursor: venue.fundingCursor }),
        ...(venue.transferCheckedTo === undefined ? {} : { transferCheckedTo: venue.transferCheckedTo }),
        ...(venue.transferCursor === undefined ? {} : { transferCursor: venue.transferCursor }),
        ...(venue.transferUnread === true ? { transferUnread: true } : {}),
        // 双向持仓不写期初，等换回单向、真同步那一次再定
        ...(baseAt === undefined || data.hedge ? {} : { baseAt }),
        ...(managedFrom === undefined || data.hedge ? {} : { managedFrom }),
      })
      if (data.balances) ensureDaySnapshot(findAccount(identity) ?? fresh, data.at)
      siblings.push(...closeSiblings(fresh))
      prune(fresh)
      if (data.audit) {
        const past = auditsOf(account.id)
        writeAudit(
          identity,
          data.audit,
          auditFills(data.audit, {
            trade: (instrument, execId) => ledger.tradeByExec(account.id, instrument, execId),
            rejected,
            known: (instrument) => deps.ensureSpec(instrument) !== null,
            hedge: data.hedge,
            checkedTo: venue.checkedTo ?? (venue.baselined ? managedFrom : venue.managedFrom) ?? null,
            first: !venue.baselined && !deferred,
            baseAt: baseAt ?? 0,
            previous: past[0]?.diffs ?? [],
            unread: unreadOf(past[0]),
            orders: data.orders,
            ordersFrom: Math.max(
              baseAt ?? 0,
              managedFrom ?? venue.managedFrom ?? 0,
              ...past.map((run) => lostSpan(run)?.to ?? 0),
            ),
            bookedOf: bookedOf(account),
            added,
            at: data.at,
          }),
          past,
        )
      }
      outcome.ok = true
    })
    // 只在内存里的，提交了再换
    if (held) hold(held, data)
    deps.changed()
    if (siblings.length > 0) deps.siblingsClosed?.(siblings)
    return outcome
  }

  /**
   * 条件单自己结束了（交易所撤了、触发后没下成）：台账里还挂着的那张条件单跟着收掉。
   * 括号单的止盈止损是交易所里的同一项算法单：这一项结束，整组子单一起收（不改备注，备注是认出场腿的标记）。
   * 触发了（triggered）只记触发的是哪一边，给后面触发出来的单认腿用。
   */
  function writeAlgos(account: Account, algos: readonly ReportedAlgo[]) {
    if (algos.length === 0) return
    const all = ordersOf(account.id)
    const byClient = new Map<string, Order>()
    const byAlgo = new Map<string, Order>()
    for (const order of all) {
      byClient.set(clientIdOf(order.id), order)
      if (nativeSlice(order)) {
        if (order.clientId) byClient.set(order.clientId, order)
        if (order.exchangeOrderId) byAlgo.set(order.exchangeOrderId, order)
      }
    }
    for (const item of algos) {
      if (item.state === 'triggered') {
        // 只记我们自己的括号单的号（别人的算法单没有子单组，也就没有收尾时清它的时机）
        if (item.side && byClient.has(item.clientId)) sides.set(`${account.id}|${item.clientId}`, item.side)
        continue
      }
      const known = (item.algoId && byAlgo.get(item.algoId)) || byClient.get(item.clientId)
      if (nativeSlice(known)) {
        if (terminal(known.state) || (item.algoId && known.exchangeOrderId && known.exchangeOrderId !== item.algoId))
          continue
        const claim = item.algoId && !known.exchangeOrderId ? { exchangeOrderId: item.algoId } : {}
        if (item.state === 'active' && (!item.algoId || known.exchangeOrderId)) continue
        const patch = item.state === 'active' ? claim : { ...claim, state: item.state, endedAt: item.at }
        const result = write({ type: 'order.update', updates: [{ id: known.id, patch }] })
        if (!result.ok) log.warn('execution', `算法委托回报没写进台账：${messageText(result.message)}`)
        else if (item.algoId) {
          byAlgo.set(item.algoId, known)
          if (!known.exchangeOrderId) claimSlice(account, known.id)
        }
        continue
      }
      if (item.state === 'active') continue
      const ended = item.state
      if (known && deps.nativeBracket && isBracketLeg(known)) {
        const live = legsAround(known, all).filter((order) => !terminal(order.state) && dec(order.filledQty).isZero())
        if (live.length === 0) continue
        const result = write({
          type: 'order.update',
          updates: live.map((order) => ({ id: order.id, patch: { state: ended, endedAt: item.at } })),
        })
        if (!result.ok) log.warn('execution', `括号单的止盈止损结束没写进台账：${messageText(result.message)}`)
        continue
      }
      if (!known || terminal(known.state) || (known.type !== 'stop' && known.type !== 'stop_limit')) continue
      const result = write({
        type: 'order.update',
        updates: [
          {
            id: known.id,
            patch: {
              state: item.state,
              endedAt: item.at,
              ...(item.note ? { comment: item.note } : {}),
            },
          },
        ],
      })
      if (!result.ok) log.warn('execution', `条件单的结束没写进台账：${messageText(result.message)}`)
    }
  }

  /** 资金流水（资金费等，#2030）：按交易所流水编号在台账内去重，逐条写入以免单条脏数据拖垮整批。 */
  function writeCashflows(
    account: Account,
    reported: readonly ReportedCashflow[],
  ): { written: number; dropped: number } {
    if (reported.length === 0) return { written: 0, dropped: 0 }
    let written = 0
    let dropped = 0
    const ordered = [...reported].sort((a, b) => a.time - b.time)
    for (const item of ordered) {
      if (!item.dedupeKey || (item.kind === 'funding' && !item.instrument)) {
        log.warn(
          'execution',
          `跳过资金流水回报（${item.dedupeKey || '无流水号'}，品种 ${item.instrument ?? '无'} 缺少品种标识或流水号无效）`,
        )
        dropped += 1
        continue
      }
      // 在市品种仍顺带补齐规格；已下架品种本地查不到规格也照常记入台账。
      if (item.kind === 'funding' && item.instrument) deps.ensureSpec(item.instrument)
      const result = write({
        type: 'cashflow.add',
        account: account.id,
        cashflows: [
          {
            time: item.time,
            kind: item.kind,
            currency: item.currency,
            amount: item.amount,
            instrument: item.instrument,
            dedupeKey: item.dedupeKey,
            ...(item.note ? { note: item.note } : {}),
          },
        ],
      })
      if (!result.ok) {
        log.warn('execution', `资金流水回报没写进台账：${messageText(result.message)}`)
        dropped += 1
      } else {
        written += result.added ?? 0
      }
    }
    return { written, dropped }
  }

  /** 把这一轮资金费同步进度合进 VenueMeta：水位只往前推，cursor 传 null 时清掉断点。 */
  function applyFundingMeta(
    venue: VenueMeta,
    funding: VenueIncrement['funding'],
  ): { next: VenueMeta; changed: boolean } {
    if (!funding) return { next: venue, changed: false }
    let changed = false
    const next: VenueMeta = { ...venue }
    if (funding.checkedTo !== undefined && funding.checkedTo > (venue.fundingCheckedTo ?? 0)) {
      next.fundingCheckedTo = funding.checkedTo
      changed = true
    }
    if (funding.cursor === null) {
      if (venue.fundingCursor !== undefined) {
        delete next.fundingCursor
        changed = true
      }
    } else if (funding.cursor !== undefined) {
      if (JSON.stringify(venue.fundingCursor) !== JSON.stringify(funding.cursor)) {
        next.fundingCursor = funding.cursor
        changed = true
      }
    }
    return { next, changed }
  }

  /** 把这一轮转入转出同步进度合进 VenueMeta：水位只往前推，cursor 传 null 时清掉断点。 */
  function applyTransferMeta(
    venue: VenueMeta,
    transfer: VenueIncrement['transfer'],
  ): { next: VenueMeta; changed: boolean } {
    if (!transfer) return { next: venue, changed: false }
    let changed = false
    const next: VenueMeta = { ...venue }
    if (transfer.checkedTo !== undefined && transfer.checkedTo > (venue.transferCheckedTo ?? 0)) {
      next.transferCheckedTo = transfer.checkedTo
      changed = true
    }
    if (transfer.cursor === null) {
      if (venue.transferCursor !== undefined) {
        delete next.transferCursor
        changed = true
      }
    } else if (transfer.cursor !== undefined) {
      if (JSON.stringify(venue.transferCursor) !== JSON.stringify(transfer.cursor)) {
        next.transferCursor = transfer.cursor
        changed = true
      }
    }
    if (transfer.unread === true) {
      if (venue.transferUnread !== true) {
        next.transferUnread = true
        changed = true
      }
    } else if (transfer.unread === false) {
      if (venue.transferUnread !== undefined) {
        delete next.transferUnread
        changed = true
      }
    }
    return { next, changed }
  }

  /** 推送来的增量（委托变化、成交）：只写事实，不比持仓（持仓推送与成交推送不同步，每次比会闪）。 */
  function writeUpdate(account: Account, data: VenueIncrement, siblings: Order[]): VenueOutcome {
    const orders = writeOrders(account, data.orders)
    writeAlgos(account, data.algos ?? [])
    const cashflows = writeCashflows(account, data.cashflows ?? [])
    const outcome: VenueOutcome = {
      ok: true,
      fills: 0,
      orders: orders.written,
      dropped: orders.dropped + cashflows.dropped,
    }
    if (!data.hedge) {
      const fills = writeFills(account, data.fills)
      outcome.fills = fills.written
      outcome.dropped += fills.dropped
    }
    siblings.push(...closeSiblings(account))
    prune(account)
    const venue = venueOf(account)
    const moved = data.books !== undefined && JSON.stringify(data.books) !== JSON.stringify(venue.positions)
    const fundingNext = applyFundingMeta(venue, data.funding)
    const transferNext = applyTransferMeta(fundingNext.next, data.transfer)
    if (data.balances || moved || fundingNext.changed || transferNext.changed) {
      const at = deps.now()
      setVenue(account, {
        ...transferNext.next,
        ...(data.balances ? balancesOf(venue, data.balances, at) : {}),
        ...(moved ? { positions: [...data.books!] } : {}),
      })
      if (data.balances) {
        const updated = (ledger.queryAll({ kind: 'accounts' }) as Account[]).find((item) => item.id === account.id)
        if (updated) ensureDaySnapshot(updated, at)
      }
    }
    return outcome
  }

  /**
   * 连着来的几条增量按次序写，能并的并进一个事务：每条照样各写各的（记录、批次、审计跟一条一条写一样），只是一起落盘、
   * 写完只通知一次。写到有事要做（followUp、对侧收掉）就在那里断开。一批里有一条写不进去，这一批整个回滚，
   * 再一条一条重写，写不进去的只丢那一条；全部写完以后把头一个错误抛给调用方。
   */
  function updateAll(identity: ExchangeIdentity, list: readonly VenueIncrement[]): VenueOutcome {
    const total: VenueOutcome = { ok: false, fills: 0, orders: 0, dropped: 0 }
    if (identity.provider === 'bit') return total
    const failures: unknown[] = []
    let index = 0
    /** 到这个下标为止一条一个事务（刚回滚过的那一批）。 */
    let soloUntil = 0
    while (index < list.length) {
      const start = index
      const siblings: Order[] = []
      const done: VenueOutcome[] = []
      // 交易所报的仓位只在内存里：等这一批真的提交了再换，回滚了就当没报过
      let held: (() => void) | undefined
      const remembered = { sides: [...sides], legClaims: [...legClaims] }
      try {
        deps.transaction(() => {
          for (let item = list[index]; item; item = list[index]) {
            const account = findAccount(identity)
            if (account) done.push(writeUpdate(account, item, siblings))
            if (account && item.positions) held = () => hold(account, item)
            index += 1
            if (index >= list.length || index <= soloUntil || siblings.length > 0) break
            if (deps.followUp?.(item.fills, index === start + 1) !== false) break
          }
        })
      } catch (error) {
        // 台账回滚了，认腿的结论也退回去
        sides.clear()
        for (const [key, side] of remembered.sides) sides.set(key, side)
        legClaims.clear()
        for (const [key, leg] of remembered.legClaims) legClaims.set(key, leg)
        if (start < soloUntil) {
          failures.push(error)
          index = start + 1
        } else {
          soloUntil = Math.min(index + 1, list.length)
          index = start
        }
        continue
      }
      held?.()
      for (const item of done) {
        total.ok = true
        total.fills += item.fills
        total.orders += item.orders
        total.dropped += item.dropped
      }
      deps.changed()
      if (siblings.length > 0) deps.siblingsClosed?.(siblings)
      deps.updated?.()
    }
    if (failures.length > 0) throw failures[0]
    return total
  }

  const update = (identity: ExchangeIdentity, data: VenueIncrement): VenueOutcome => updateAll(identity, [data])

  /** 认腿缓存里现在有几条（测试看收尾时清没清）。 */
  const cacheSize = () => ({ sides: sides.size, legClaims: legClaims.size })

  return {
    claimSlice,
    link,
    startup,
    snapshot,
    update,
    updateAll,
    begin,
    fillsState,
    exchangePosition,
    split: (accountId: string, instrument: string) => holding.get(accountId)?.split.has(instrument) === true,
    unresolvedSides,
    cacheSize,
  }
}

export type VenueReports = Omit<ReturnType<typeof createVenueReports>, 'claimSlice'>
