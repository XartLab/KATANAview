// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import {
  isSliceChild,
  bracketEntryOf,
  exitLegOf,
  type ExitLegName,
  dec,
  D,
  type Dec,
  type Ledger,
  LIVE_ORDER_STATES,
  type Order,
  type Side,
  type Trade,
  type Trip,
  formatQty,
  formatSignedMoney,
  tripEntryCost,
  type InstrumentSpec,
  type Account,
  type TriggerPxType,
} from '@katanaview/ledger'
import { triggerName } from '../../kit/alerts/trigger-names'
import { typeName } from '../../kit/order/order-ticket-model'
import { isPositionLineAccount } from '../../kit/order/position-accounts'
import { hasPnl, type PnlText } from './position-pnl'
import { orderRemaining } from './trade-inputs'

// 回放交易在图上的样子（#253，照 TradingView Replay Trading 的图上交易：委托线、持仓线、止盈止损、成交箭头）。
// 这里是纯函数：台账里的委托、持仓、成交 → 要画哪几条线、哪几个箭头。怎么画在图表包的价格线（标签条、✕）与成交箭头上，
// 怎么改（拖线改价、✕ 撤单平仓）在 TradeOverlay 里，都走 Execution Gateway。
// 标签条的写法（名字 | 数量或浮动盈亏 | ✕）与 ✕ 的位置照 TradingView；颜色、字号、线型 TradingView 里的具体取值：待核对。

/** 图上交易线的 id 前缀：单击 / 右键命中的 id 以它开头就是交易线。 */
export const TRADE_LINE = 'trade:'
export const POSITION_LINE = `${TRADE_LINE}position`
export const CLOSE_SUFFIX = ':close'
export const REVERSE_SUFFIX = ':reverse'
/** 点持仓线标签条的名字块或盈亏段（#1732 F5）：切换盈亏单位。 */
export const TAG_SUFFIX = ':tag'
/** 药丸上的 ✓ 与 ⟲（命中 id 是「线 id:confirm」「线 id:revert」）：改价待定、止盈止损草稿、刚改过的撤销。 */
export const CONFIRM_SUFFIX = ':confirm'
export const REVERT_SUFFIX = ':revert'
/** 拖出来、还没确认的止盈止损草稿药丸（#1732 F6）。 */
export const DRAFT_LINE = `${TRADE_LINE}draft`

export type OrderField = 'price' | 'stopPrice'
export type TradeTarget = { kind: 'position' } | { kind: 'order'; orderId: string; field: OrderField }

export const orderLineId = (orderId: string, field: OrderField) => `${TRADE_LINE}order:${orderId}:${field}`
/** 只读委托线的 id（#716）：跟只读持仓线一样带 `ro:`，parseTradeLine 不认它，点不中、拖不动。 */
export const readOnlyOrderLineId = (accountId: string, orderId: string, field: OrderField) =>
  `${TRADE_LINE}ro:order:${accountId}:${orderId}:${field}`

/** 命中的 id → 哪条线、是不是点在 ✕ 或 ⇅ 上；不是交易线是 null。 */
export function parseTradeLine(id: string | null): { target: TradeTarget; close: boolean; reverse: boolean } | null {
  if (!id?.startsWith(TRADE_LINE)) return null
  const close = id.endsWith(CLOSE_SUFFIX)
  const reverse = id.endsWith(REVERSE_SUFFIX)
  const body = close ? id.slice(0, -CLOSE_SUFFIX.length) : reverse ? id.slice(0, -REVERSE_SUFFIX.length) : id
  if (body === POSITION_LINE) return { target: { kind: 'position' }, close, reverse }
  const match = /^trade:order:(.+):(price|stopPrice)$/.exec(body)
  return match ? { target: { kind: 'order', orderId: match[1], field: match[2] as OrderField }, close, reverse } : null
}

export type LineTone = 'buy' | 'sell' | 'position'

/**
 * 持仓线标签条左边的小块：反手钮（能点）、止盈 / 止损把手（照 TradingView 新版：按住 TP / SL 往外拖出止盈止损，draggable）。
 * 草稿的 ✓ ⟲、改过的 ⟲ 撤销不在标签条上，在药丸上（跟委托药丸同一种圆钮）。
 */
export type LineChip = {
  key: 'reverse' | 'takeProfit' | 'stopLoss'
  interactive: boolean
  draggable?: boolean
}

export type TradeLineSpec = {
  id: string
  target: TradeTarget
  price: number
  tone: LineTone
  /** 持仓朝向决定止盈、止损把手的上下顺序，不解析本地化的标题。 */
  positionSide?: Side
  /** 标签条第一段：「买 限价」「止盈」「多」。 */
  title: string
  /** 标签条第二段：数量，持仓线上是数量加浮动盈亏。 */
  body: string
  /** 第二段的字色：持仓的盈亏涨绿跌红；没有是 null。 */
  bodyTone: 'up' | 'down' | null
  /** 持仓上的保护单按最新价校验。 */
  protection: boolean
  /** 模拟持仓的保护腿。qty 是本单未成交量，level 是配对后的档号，单档不编号。 */
  paperExit?: { qty: string; level?: number }
  /** 出场单是止盈还是止损（不是出场单是 null）。 */
  leg: ExitLegName | null
  draggable: boolean | 'out'
  /** 标签条靠右贴着价格轴（持仓线）还是靠左（委托线）。 */
  align: 'left' | 'right'
  chips: readonly LineChip[]
  /** 能点、能拖、能 ✕；不能的（手工 / 导入账户的持仓线）只画，不命中。 */
  interactive: boolean
  /** 持仓线的外观（设置 › 交易，#1732 F5）；不给跟主题。 */
  look?: PositionLook
  /** 拖到的价吸附到最小价位（品种的 tickSize）；不知道不给。 */
  step?: number
  /**
   * 能挂止盈止损的入场单（照 TradingView：挂单药丸上下的 TP / SL 虚线小块，拖出来挂在这张单上）：方向、入场价、数量，
   * 拖的时候按入场价 × 数量写预计盈亏、按入场价判在不在对的一边。别的线没有。
   */
  entry?: { orderId: string; side: Side; price: number; qty: string }
  /** 挂在入场单上的止盈止损（括号单的腿）：指着哪张入场单；armed 是入场单已经有成交（腿生效，实线），没成交前虚线。 */
  bracket?: { entry: string; armed: boolean; remaining?: string }
}

/**
 * 持仓线的外观设置（照 ATAS Trading settings › Position：Offset、Text Color、Background、Positive / Negative PnL，
 * help.atas.net trading-settings，2026-11-10 读自 #1732 调研第 28 行）。名字块上的字色按底色自动取可读的，不单设。
 */
export type PositionLook = {
  /** 线与名字块的颜色。 */
  line?: string
  /** 第二段（盈亏）的底色。 */
  background?: string
  /** 盈、亏的字色。 */
  up?: string
  down?: string
  /** 标签条离价格轴再挪开多少像素。 */
  offset?: number
  /** 点标签条切换盈亏单位。 */
  clickable?: boolean
}

export const isLive = (order: Pick<Order, 'state'>) => LIVE_ORDER_STATES.includes(order.state)

/**
 * 平时图上的只读委托线要的委托（#1275）：台账里这个品种还挂着的（working、partial），按状态筛，不截条数。
 * 原来是 queryAll 带 limit: 5000 查出来再筛；queryAll 本来就不截条数（ledger-store.ts 的 queryAll 用 Infinity），所以没漏过单子，
 * 改成按状态查是省掉复制全部历史委托（PR #2109 审查）。
 */
export const idleOrders = (ledger: Pick<Ledger, 'queryAll'>, instrument: string): Order[] =>
  (ledger.queryAll({ kind: 'orders', instrument, states: LIVE_ORDER_STATES }) as Order[]).filter(
    (order) => !isSliceChild(order),
  )

/** 止盈、止损的名字（台账里的备注是写下去的数据，不随语言变；这里是显示用的）。 */
export const exitLegName = (leg: 'takeProfit' | 'stopLoss') =>
  leg === 'takeProfit' ? t`止盈` : t({ message: '止损', context: '止盈止损腿' })
/** 腿的标题：触发价看的不是最新价时后面跟上它（止盈 · 标记价）。 */
const legTitle = (name: string, type: TriggerPxType | null | undefined) =>
  type && type !== 'last' ? `${name} · ${triggerName(type)}` : name
const sideName = (side: Side) => (side === 'buy' ? t`买` : t`卖`)
const tone = (side: Side): LineTone => (side === 'buy' ? 'buy' : 'sell')

// 引擎快照没有台账元数据，画只读线也不需要虚构建单时间或入账批次。
export type LineOrder = Pick<
  Order,
  | 'id'
  | 'accountId'
  | 'instrument'
  | 'type'
  | 'side'
  | 'state'
  | 'qty'
  | 'filledQty'
  | 'price'
  | 'stopPrice'
  | 'avgPrice'
  | 'triggerPxType'
  | 'comment'
  | 'parentId'
  | 'slice'
  | 'exchangeOrderId'
> & { createdAt?: number }

/** 数量文字：部分成交时写「已成交/总量」；位数按数量步长（ledger/format.ts），步长不知道时最多 8 位去掉末尾的 0。 */
const qtyText = (order: LineOrder, qtyPlaces: number | null) =>
  order.state === 'partial' && !dec(order.filledQty).isZero()
    ? `${formatQty(order.filledQty, qtyPlaces)}/${formatQty(order.qty, qtyPlaces)}`
    : formatQty(order.qty, qtyPlaces)

/** 价格字符串 → 画线用的数字；不成立（空、非正）是 null。 */
export const linePrice = (value: string | null): number | null => {
  if (value === null) return null
  const number = Number(value)
  return Number.isFinite(number) && number > 0 ? number : null
}

/** 模拟盘的 OCO 组首单 id 即组号，另一腿用 oco:<组首单号>。随入场单成交的两腿共用入场单号。 */
function paperExits(orders: readonly LineOrder[], instrument: string, byId: ReadonlyMap<string, LineOrder>) {
  const roots = new Map<string, string>()
  const created = new Map<string, number>()
  for (const order of orders) {
    if (order.createdAt === undefined || order.instrument !== instrument || !isLive(order)) continue
    const parent = bracketEntryOf(order)
    const host = parent ? byId.get(parent) : undefined
    if (!exitLegOf(order)?.protection && (!parent || (host && isLive(host)))) continue
    const root = parent ?? (order.exchangeOrderId?.startsWith('oco:') ? order.exchangeOrderId.slice(4) : order.id)
    roots.set(order.id, root)
    created.set(root, Math.min(created.get(root) ?? order.createdAt, order.createdAt))
  }
  const levels = new Map<string, number>()
  if (created.size > 1) {
    const ordered = [...created].sort(([a, at], [b, bt]) => at - bt || a.localeCompare(b, 'en', { numeric: true }))
    ordered.forEach(([root], index) => levels.set(root, index + 1))
  }
  return (order: LineOrder) => {
    const root = roots.get(order.id)
    return root ? { qty: orderRemaining(order), level: levels.get(root) } : undefined
  }
}

/** 分档后或只剩部分保护时，不能再从持仓主线拖出整仓操作。各单仍能单独改价和撤单。 */
export function canPullPaper(lines: readonly TradeLineSpec[], heldQty: string): boolean {
  return !lines.some(
    ({ paperExit }) => paperExit && (paperExit.level !== undefined || !dec(paperExit.qty).eq(dec(heldQty).abs())),
  )
}

/** 仅用于估算。未成交时预览整单，成交后只算保护腿尚未退出的量，且不超过入场成交量。 */
export function bracketProjection<T extends LineOrder>(parent: T, remaining?: string): T {
  if (remaining === undefined || dec(parent.filledQty).isZero()) return parent
  const qty = dec(remaining).lt(dec(parent.filledQty)) ? remaining : parent.filledQty
  return { ...parent, price: parent.avgPrice ?? parent.price, qty }
}

/** 挂着的委托各画一条线（止损限价两条：触发价、限价）；出场单标「止盈」「止损」。 */
export function orderLines<T extends LineOrder>(
  orders: readonly T[],
  instrument: string,
  /** 止盈止损要成交的价上的盈亏文字（按设置的单位）；没给或算不出，标签里还是写数量。 */
  project?: (price: number, remaining?: string) => PnlText | null,
  qtyPlaces: number | null = null,
  /** 能拖、能 ✕（回放账户、能下单的交易所账户）；false 只画（手工、导入账户）。 */
  editable = true,
  /** 交易所账户（#1700）：持仓上的止盈止损交易所不让改价（OKX 要撤了重挂），只能点 ✕ 撤，不能拖；挂单上的腿经网关的 setBrackets 改，能拖。 */
  exchange = false,
  /** 挂单上能后挂止盈止损（场所没说不能，QMT 不能）；projectEntry 是腿成交在 price 上、按入场价 × 数量算的盈亏。 */
  brackets?: { projectEntry?: (entry: T, price: number) => PnlText | null },
  paperPosition = false,
): TradeLineSpec[] {
  const out: TradeLineSpec[] = []
  const byId = new Map(orders.map((order) => [order.id, order]))
  const paperExitOf = paperPosition ? paperExits(orders, instrument, byId) : undefined
  const legsOn = new Map<string, Set<ExitLegName>>()
  for (const order of orders) {
    const entry = bracketEntryOf(order)
    const leg = exitLegOf(order)?.leg ?? (order.type === 'limit' ? 'takeProfit' : 'stopLoss')
    if (entry && isLive(order)) legsOn.set(entry, new Set([...(legsOn.get(entry) ?? []), leg]))
  }
  for (const order of orders) {
    if (order.instrument !== instrument || !isLive(order)) continue
    const exit = exitLegOf(order)
    const parentId = bracketEntryOf(order)
    const parent = parentId ? byId.get(parentId) : undefined
    const liveParent = parent !== undefined && isLive(parent)
    const remaining = parentId ? orderRemaining(order) : undefined
    // 模拟入场成交后，随单止盈止损跟随持仓。改单仍按原单号定位。
    const paperExit = paperExitOf?.(order)
    const protection = exit?.protection === true || !!paperExit
    // 入场单：药丸上下给 TP / SL 把手（已经挂了的那一边不给），画在限价那条线上（止损单是触发价）
    const modifiable = editable && !order.slice
    const attach = modifiable && brackets !== undefined && exit === null && parentId === null
    const one = (field: OrderField, name: string) => {
      const price = linePrice(field === 'price' ? order.price : order.stopPrice)
      if (price === null) return
      const projected = paperExit
        ? project?.(price, paperExit.qty)
        : exit
          ? parent && brackets?.projectEntry
            ? brackets.projectEntry(bracketProjection(parent, remaining), price)
            : (project?.(price) ?? null)
          : null
      const shown = hasPnl(projected) ? projected : null
      const title = exit ? legTitle(exitLegName(exit.leg), order.triggerPxType) : name
      const handles =
        attach && field === (order.type === 'stop' ? 'stopPrice' : 'price')
          ? (['takeProfit', 'stopLoss'] as const).filter((leg) => !legsOn.get(order.id)?.has(leg))
          : []
      out.push({
        id: editable ? orderLineId(order.id, field) : readOnlyOrderLineId(order.accountId, order.id, field),
        target: { kind: 'order', orderId: order.id, field },
        price,
        tone: tone(order.side),
        title: paperExit
          ? `${title}${paperExit.level ? ` #${paperExit.level}` : ''} · ${formatQty(paperExit.qty, qtyPlaces)}`
          : title,
        body: shown ? shown.text : paperExit ? '' : qtyText(order, qtyPlaces),
        bodyTone: shown ? shown.tone : null,
        protection,
        ...(paperExit ? { paperExit } : {}),
        leg: exit?.leg ?? (parentId ? (order.type === 'limit' ? 'takeProfit' : 'stopLoss') : null),
        draggable: modifiable && !(exchange && exit && !liveParent),
        // 持仓上的止盈止损贴右，跟持仓标签条一列（从 TP / SL 把手拖出来的就落在这一列，不左右跳）；挂单与括号单靠左
        align: protection ? 'right' : 'left',
        chips: handles.map((key) => ({ key, interactive: false, draggable: true })),
        interactive: editable,
        ...(handles.length > 0 || attach
          ? { entry: { orderId: order.id, side: order.side, price, qty: order.qty } }
          : {}),
        ...(parentId
          ? {
              bracket: { entry: parentId, remaining, armed: !parent || !dec(parent.filledQty).isZero() || !liveParent },
            }
          : {}),
      })
    }
    const side = sideName(order.side)
    if (order.type === 'limit') one('price', `${side} ${typeName('limit')}`)
    else if (order.type === 'stop') one('stopPrice', `${side} ${typeName('stop')}`)
    else if (order.type === 'stop_limit') {
      one('stopPrice', t`${side} ${typeName('stop_limit')}触发`)
      one('price', t`${side} ${typeName('stop_limit')}限价`)
    }
  }
  return out
}

export type PositionInput = { qty: string; avgPrice: string | null; pnl: PnlText | null }
export type PositionLineOptions = {
  /** 画哪条线：回放账户是 POSITION_LINE，别的账户（只读）各给一个自己的。 */
  id?: string
  /** 能操作（✕、⇅、往外拖）；手工 / 导入账户的持仓只读。 */
  editable?: boolean
  /** 设置里的「反手按钮」。 */
  reverseButton?: boolean
  /** 能不能从线上往外拖出止盈止损（回放账户能；交易所账户现在不能给已有持仓单独加，#1700）。默认能。 */
  dragOut?: boolean
  /** 已经有止盈 / 止损委托的不再画占位块（线本身在图上）。 */
  hasTakeProfit?: boolean
  hasStopLoss?: boolean
  /** 数量写几位小数（数量步长）；不知道是 null。 */
  qtyPlaces?: number | null
  /** 外观（设置 › 交易）。 */
  look?: PositionLook
  /** 有拖出来、还没确认的止盈止损草稿（#1732 F6）：先不给把手，草稿药丸上 ✓ 确认、⟲ 放弃。 */
  draft?: boolean
  /** 账户牌（模拟盘写「模拟」，#1108）：写在标签条最前面，让人一眼知道这条线不是真钱。 */
  badge?: string
}

/**
 * 持仓线：画在开仓均价上，标签条贴右侧价格轴，写多 / 空与数量、浮动盈亏（照设置的单位；有最新价才有，没有写「—」，不猜）；
 * 左边是 ⇅ 反手钮和止盈、止损两个把手。能下单的账户（回放、本机模拟盘）的持仓才能操作：线本身不动，按住 TP / SL 往外拖
 * 设那一边；从线上往外拖按拖到均价的哪一边决定。
 */
export function positionLine(position: PositionInput | null, options: PositionLineOptions = {}): TradeLineSpec | null {
  if (!position) return null
  const editable = options.editable ?? true
  const qty = dec(position.qty)
  const price = linePrice(position.avgPrice)
  if (qty.isZero() || price === null) return null
  const pnl = position.pnl
  const chips: LineChip[] = []
  if (editable) {
    if (options.reverseButton ?? true) chips.push({ key: 'reverse', interactive: true })
    if (!options.draft) {
      const handle = options.dragOut ?? true
      if (!options.hasTakeProfit) chips.push({ key: 'takeProfit', interactive: false, draggable: handle })
      if (!options.hasStopLoss) chips.push({ key: 'stopLoss', interactive: false, draggable: handle })
    }
  }
  return {
    id: options.id ?? POSITION_LINE,
    target: { kind: 'position' },
    price,
    tone: 'position',
    positionSide: qty.gt(0) ? 'buy' : 'sell',
    title:
      (options.badge ? `${options.badge} ` : '') +
      (qty.gt(0)
        ? t`多 ${formatQty(qty.abs().toFixed(), options.qtyPlaces ?? null)}`
        : t`空 ${formatQty(qty.abs().toFixed(), options.qtyPlaces ?? null)}`),
    body: pnl?.text ?? '—',
    bodyTone: pnl?.tone ?? null,
    protection: false,
    leg: null,
    draggable: editable && (options.dragOut ?? true) ? 'out' : false,
    align: 'right',
    chips,
    interactive: editable,
    ...(options.look ? { look: options.look } : {}),
  }
}

/** 全部交易线（持仓线在前，先画在下面，委托线压在上面好点中）。 */
export function planTradeLines(
  orders: readonly Order[],
  position: PositionInput | null,
  instrument: string,
  options: PositionLineOptions & {
    project?: (price: number, remaining?: string) => PnlText | null
    paperPosition?: boolean
    brackets?: { projectEntry?: (entry: Order, price: number) => PnlText | null }
  } = {},
): TradeLineSpec[] {
  const live = orderLines(
    orders,
    instrument,
    options.project,
    options.qtyPlaces ?? null,
    true,
    false,
    options.brackets,
    options.paperPosition,
  )
  const held = positionLine(position, {
    ...options,
    dragOut: position && options.paperPosition && !canPullPaper(live, position.qty) ? false : options.dragOut,
    hasTakeProfit: live.some((line) => line.protection && line.leg === 'takeProfit'),
    hasStopLoss: live.some((line) => line.protection && line.leg === 'stopLoss'),
  })
  return [...(held ? [held] : []), ...live]
}

/**
 * 把止盈止损从持仓线上往外拖：拖到的价在开仓均价的哪一边决定是止盈还是止损（多头：高于均价是止盈、低于是止损；空头反过来）；
 * 正好在均价上不算。合不合理（在最新价的哪一边）由 Gateway 校验。
 */
export function dragOutLeg(heldQty: string, entry: number, price: number): ExitLegName | null {
  if (price === entry) return null
  const long = dec(heldQty).gt(0)
  return price > entry === long ? 'takeProfit' : 'stopLoss'
}

/**
 * 成交在这一笔交易里的作用（从台账的 Trip 步骤推，不另算持仓）：让持仓从 0 变非 0 是「开」、同向增加是「加」、减少或归零是「平」，
 * 后面接多或空（指那一笔的方向）。一次成交穿过 0（反手）在两笔里各出现一步：写成「反手开多 / 反手开空」（新方向，数量是整张委托的量），
 * 不拆成「平 + 开」两个标签。没有对应的 Trip（读不到、缺开仓数据）时退回「买 / 卖」。
 */
export function fillRole(
  fillId: string,
  side: Side,
  trips: readonly Trip[],
  /** 这一笔是强平掉的：写「强平多 / 强平空」，不写成自己平的。 */
  liquidated = false,
): { text: string; effect: 'open' | 'add' | 'close' | 'reverse' | null } {
  const hits = trips.flatMap((trip) =>
    trip.steps.filter((step) => step.fillId === fillId).map((step) => ({ trip, step })),
  )
  if (liquidated) return { text: side === 'sell' ? t`强平多` : t`强平空`, effect: 'close' }
  if (hits.length === 0) return { text: side === 'buy' ? t`买` : t`卖`, effect: null }
  if (hits.length > 1) {
    const opened = hits.find((hit) => hit.step.effect === 'open') ?? hits[hits.length - 1]
    return { text: opened.trip.direction === 'long' ? t`反手开多` : t`反手开空`, effect: 'reverse' }
  }
  const { trip, step } = hits[0]
  if (step.effect === 'close') return { text: trip.direction === 'long' ? t`平多` : t`平空`, effect: 'close' }
  const first = dec(step.qtyAfter).minus(dec(step.qty)).isZero()
  const long = trip.direction === 'long'
  return { text: first ? (long ? t`开多` : t`开空`) : long ? t`加多` : t`加空`, effect: first ? 'open' : 'add' }
}

/** 聚焦的那一笔：trip 是它的 id（null 没有聚焦）；spec 用来算开仓成本（没有就不写百分比）；qtyPlaces 同成交标签。 */
export type TripFocusInput = {
  trip: string | null
  spec: Pick<InstrumentSpec, 'kind' | 'contractSize'> | undefined
  qtyPlaces: number | null
}

/** 带正负号的百分比，两位小数：+0.17% / −1.50%；写出来是零的不带号。 */
function signedPercent(value: Dec): string {
  const body = value.abs().toFixed(2)
  return /[1-9]/.test(body) ? `${value.isNegative() ? '−' : '+'}${body}%` : '0.00%'
}

/**
 * 聚焦的那一笔出场处的标签条：名字块「平空 1.000」（作用、平掉的数量），第二段「+166.30 USDT（+0.17%）」（净盈亏带币种，
 * 占开仓成本的百分比；开仓成本算不出来就只写金额）。样式与价格线的标签条一致。
 */
function focusLabel(trip: Trip, focus: TripFocusInput): { title: string; body: string; exit: Side } {
  const closed = trip.steps.reduce(
    (total, step) => (step.effect === 'close' ? total.plus(dec(step.qty)) : total),
    dec('0'),
  )
  const closedText = formatQty(closed.toFixed(), focus.qtyPlaces)
  const liquidated = trip.flags.includes('liquidated')
  const title =
    trip.direction === 'long'
      ? liquidated
        ? t`强平多 ${closedText}`
        : t`平多 ${closedText}`
      : liquidated
        ? t`强平空 ${closedText}`
        : t`平空 ${closedText}`
  const money = `${formatSignedMoney(trip.net, trip.pnlCurrency)} ${trip.pnlCurrency}`
  const cost = focus.spec ? tripEntryCost(trip, focus.spec) : null
  return {
    title,
    // 平空是买入出场、平多是卖出出场
    exit: trip.direction === 'long' ? 'sell' : 'buy',
    body: cost?.gt(0) ? t`${money}（${signedPercent(dec(trip.net).div(cost).times(100))}）` : money,
  }
}

/**
 * 一笔交易的连线：已平的每笔从进场（均价）到出场（均价）一条虚线，净盈亏 ≥ 0 算赚。进行中的没有出场，不画（简单做法：
 * 等平了再连，不拿最新价当出场）；进场、出场时间相同的（一根内开平）也连。
 */
export function planTradeLinks(trips: readonly Trip[], instrument: string, focus: TripFocusInput | null = null) {
  return trips.flatMap((trip) => {
    if (trip.instrument !== instrument || trip.status !== 'closed' || trip.closeTime === null || trip.avgExit === null)
      return []
    const fromPrice = Number(trip.avgEntry)
    const toPrice = Number(trip.avgExit)
    if (!(fromPrice > 0) || !(toPrice > 0)) return []
    return [
      {
        id: trip.id,
        fromTime: trip.openTime,
        fromPrice,
        toTime: trip.closeTime,
        toPrice,
        profit: !dec(trip.net).lt(0),
        ...(focus?.trip === trip.id ? { focus: focusLabel(trip, focus) } : {}),
      },
    ]
  })
}

const mergedFills = (count: number) => t`合并了 ${count} 笔成交`

/**
 * 成交箭头：这个账户这个品种的成交，同一张委托的几笔成交并成一个箭头（一张市价单常常吃好几笔逐笔，一笔一个箭头会叠成一摞字）：
 * 画在第一笔成交的那根柱上，数量是几笔之和，价是按量加权的均价（小数位不超过几笔成交价里最长的那个，不凭空多出精度）。
 * 没有委托号的成交各自一个箭头。多个账户的成交一起给也行（委托号按账户分开并）。
 * 标签写作用和数量（「开多 1」「平空 0.5」，作用见 fillRole，trips 给这个账户这个品种的 Trip）；价与时间不写在标签里。
 */
export function planFillMarkers(
  trades: readonly Pick<
    Trade,
    'id' | 'instrument' | 'accountId' | 'orderId' | 'kind' | 'side' | 'price' | 'qty' | 'time' | 'pricing'
  >[],
  instrument: string,
  qtyPlaces: number | null = null,
  /** 成交标签（TradingView 的 Execution labels）：false 只画箭头，不写字。 */
  labels = false,
  trips: readonly Trip[] = [],
) {
  type Group = {
    id: string
    time: number
    side: Side
    qty: Dec
    cost: Dec
    places: number
    count: number
    liquidated: boolean
  }
  const groups = new Map<string, Group>()
  for (const trade of trades) {
    if (trade.instrument !== instrument || trade.kind !== 'fill') continue
    const price = dec(trade.price)
    if (!price.isFinite() || !price.gt(0)) continue
    const qty = dec(trade.qty)
    const key = trade.orderId === null ? `trade:${trade.id}` : `order:${trade.accountId}:${trade.orderId}:${trade.side}`
    const group = groups.get(key)
    const places = price.decimalPlaces() ?? 0
    if (group) {
      group.count++
      group.qty = group.qty.plus(qty)
      group.cost = group.cost.plus(price.times(qty))
      group.places = Math.max(group.places, places)
    } else
      groups.set(key, {
        id: trade.id,
        time: trade.time,
        side: trade.side,
        qty,
        cost: price.times(qty),
        places,
        liquidated: trade.pricing?.basis === 'liquidation',
        count: 1,
      })
  }
  return [...groups.values()].flatMap((group) => {
    if (!group.qty.gt(0)) return []
    const average = group.cost.div(group.qty).decimalPlaces(group.places, D.ROUND_HALF_EVEN)
    const label = `${fillRole(group.id, group.side, trips, group.liquidated).text} ${formatQty(group.qty.toFixed(), qtyPlaces)}`
    const detail = `${label} @ ${average.toFixed()}`
    return [
      {
        id: group.id,
        time: group.time,
        price: average.toNumber(),
        side: group.side,
        text: labels ? label : '',
        tooltip: `${t`成交`} · ${detail}`,
        count: group.count,
        compact: mergedFills,
      },
    ]
  })
}

/** 设置「成交与委托账户」的「全部账户」。 */
export const ALL_ACCOUNTS = 'all'

export type IdleTradeInput = {
  accounts: readonly Pick<Account, 'id' | 'archivedAt' | 'source'>[]
  /** 台账里这个品种的委托、成交、Trip（各账户都在里面，这里按账户筛）。 */
  orders: readonly Order[]
  trades: readonly Trade[]
  trips: readonly Trip[]
  instrument: string
  /** 设置「成交与委托账户」：ALL_ACCOUNTS 或一个账户 id。 */
  account: string
  /** 正在预览的模拟交易所账户。默认只画它的挂单，指定别的账户仍可查阅，不接受操作。 */
  simulation?: string | null
  /** 能下单的交易所账户号（#1700）：它们的委托线能拖、能 ✕；别的账户只画。 */
  editable?: ReadonlySet<string>
  /** 当前能设保护的模拟持仓。其他账户的保护单仍按交易所规则处理。 */
  paperProtection?: { accountId: string; project: (price: number, remaining?: string) => PnlText | null }
  /** 设置「成交标记」「成交标签」。 */
  showFills: boolean
  labels: boolean
  /** 画不画只读委托线：回放跟着这张图时不画（同持仓线，回放时刻与实时的委托混着画对不上）。 */
  withOrders: boolean
  qtyPlaces: number | null
  /** 能下单的账户里，挂单上能后挂止盈止损的（场所没说不能）；腿的预计盈亏按入场价 × 数量。 */
  brackets?: { accounts: ReadonlySet<string>; projectEntry?: (entry: Order, price: number) => PnlText | null }
}

/**
 * 平时（这张图不在回放交易里）图上的交易（#716）：台账里这个品种的成交画成交箭头、挂着的委托画只读委托线（不能拖、不能 ✕：
 * 非回放账户改单要等网关接通），不只回放账户的。成交看全部没归档的账户；委托只看手工、导入、模拟盘这类账户（回放账户的委托是回放时刻的，
 * 不在平时的图上画，见 position-lines.ts）。设置「成交与委托账户」指定了一个就只看它；「成交标记」关了没有箭头与连线，委托线照画
 * （TradingView 的 Executions 与 Orders 是两个开关，2026-10-26 读自 docs/parity/tradingview.md 第 4 节 45、47 行）。
 */
export function idleTradePlan(input: IdleTradeInput) {
  const picked = (id: string) => input.account === ALL_ACCOUNTS || input.account === id
  const active = new Set(input.accounts.filter((a) => a.archivedAt === null && picked(a.id)).map((a) => a.id))
  const lineAccount = input.account === ALL_ACCOUNTS ? (input.simulation ?? ALL_ACCOUNTS) : input.account
  const editable =
    input.simulation && input.simulation !== lineAccount ? new Set<string>() : (input.editable ?? new Set<string>())
  const lines: TradeLineSpec[] = []
  if (input.withOrders) {
    // 按账户找入场单及保护腿，不能用另一账户的持仓给这条线算盈亏或开放改价。
    const byAccount = new Map<string, Order[]>()
    for (const order of input.orders) {
      const group = byAccount.get(order.accountId) ?? []
      group.push(order)
      byAccount.set(order.accountId, group)
    }
    for (const account of input.accounts) {
      if (!isPositionLineAccount(account) || (lineAccount !== ALL_ACCOUNTS && account.id !== lineAccount)) continue
      const orders = byAccount.get(account.id)
      if (!orders) continue
      const canEdit = editable.has(account.id)
      const paper = canEdit && account.source === 'paper' && input.paperProtection?.accountId === account.id
      lines.push(
        ...orderLines(
          orders,
          input.instrument,
          paper ? input.paperProtection?.project : undefined,
          input.qtyPlaces,
          canEdit,
          !paper,
          canEdit && input.brackets?.accounts.has(account.id) ? input.brackets : undefined,
          paper,
        ),
      )
    }
  }
  const trips = input.showFills ? input.trips.filter((trip) => active.has(trip.accountId)) : []
  const markers = input.showFills
    ? planFillMarkers(
        input.trades.filter((trade) => active.has(trade.accountId)),
        input.instrument,
        input.qtyPlaces,
        input.labels,
        trips,
      )
    : []
  return { lines, markers, trips }
}

/** 画线给 Gateway 的价格字符串：数字 → 十进制字符串（不带科学计数）。 */
export const priceText = (price: number): string => new D(price).toFixed()
