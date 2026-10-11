import { createStore } from '@tanstack/react-store'
import { log } from '../logging/log'
import type { InstrumentInput } from '../ledger/actions'
import type { Ledger } from '../ledger/ledger-store'
import { canon, dec, isMultiple, normalize, parseDec, ZERO, type Dec } from '../ledger/num'
import type { Account, InstrumentSpec, Money, Order, OrderType, Side } from '../ledger/types'
import { createReplayVenue } from './replay-venue'
import {
  DEFAULT_VENUE_CONFIG,
  reject,
  type AccountVenueConfig,
  type GatewayResult,
  type OrderRequest,
  type ReplayPort,
  type Venue,
  type VenueOrderChange,
  type VenueUpdate,
} from './types'

// Execution Gateway（决策记录 0006、0016）：仓库里唯一能下单、改单、撤单的地方。界面和 Agent 都只经它：
// - 全局交易锁：锁上时一切下单、改单、撤单、平仓、反手都拒（已经挂在场所里的单照常撮合：锁拦的是进口，不冻结市场）。
// - 账户权威与场所：账户来源决定它只能用哪种场所；回放账户只能用回放场所，来源与场所对不上就拒。
// - Agent 只能提交待确认的订单，人确认后才进这里；Agent 不能开关锁，也不能直接下单。
// - 台账里的订单与成交只有这里的写入口（ledger.claimAdapter）写得了；台账的手工补录、导入是「记已经发生的事」，不下单。
// 场所撮合出来的成交、委托状态的变化，由这里写进台账（经 ledger 的 LedgerAction）。

/** 锁的状态存在本机存储里：刷新页面不会自己解锁，开着的几个标签页共用一份。 */
export const TRADE_LOCK_KEY = 'katana.console.trade-lock'

/** 锁上时拦下的操作（读不到 ATAS 的说法，选更安全的：用户发起的交易操作全拦，**待核对**，见决策记录 0016）。 */
export const LOCKED_OPERATIONS = ['place', 'amend', 'cancel', 'close', 'reverse', 'accept'] as const

const MAX_WORKING = 200
const MAX_PENDING = 50
const MAX_COMMENT = 400

export type PendingOrder = {
  id: string
  request: OrderRequest
  /** Agent 写的理由。 */
  note: string
  submittedAt: number
  state: 'pending' | 'accepted' | 'rejected'
  /** 接受后下单的结果，或拒绝的原因。 */
  outcome: string
}

export type GatewayState = {
  locked: boolean
  pending: PendingOrder[]
  /** 每次变化加一，界面订阅它。 */
  version: number
}

export type PositionView = {
  accountId: string
  instrument: string
  /** 有符号：多头正、空头负。 */
  qty: string
  avgPrice: string | null
  realizedPnl: Money[]
  fees: Money[]
  /** 回放到的最新价；没有就是 null，浮动盈亏也是 null（不猜）。 */
  last: string | null
  unrealized: Money | null
}

export type ReplayAccountInput = {
  name: string
  currency: string
  /** 起始资金（入金流水，时间是回放当时的时刻）；不填就不记。 */
  initialCash?: string
  /** 佣金：按成交额的比例（0.0004 是万四）与按每单位数量的固定额，两项相加；默认都是 0。 */
  commissionRate?: string
  commissionPerUnit?: string
  slippageTicks?: number
  limitTouchFills?: boolean
}

export type GatewayDeps = {
  ledger: Ledger
  storage: { getItem: (key: string) => string | null; setItem: (key: string, value: string) => void }
  replay: ReplayPort
  /** 台账里还没有的品种，从这里取规格（品种目录）；认不得返回 null。 */
  specFor: (instrument: string) => InstrumentInput | null
  newId?: () => string
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

type Prepared = {
  account: Account
  venue: Venue
  spec: InstrumentSpec
  qty: string
  price: string | null
  stopPrice: string | null
  takeProfit: string | null
  stopLoss: string | null
  comment: string
}

export function createGateway(deps: GatewayDeps) {
  const { ledger, storage } = deps
  const newId = deps.newId ?? (() => crypto.randomUUID())
  const token = newId().slice(0, 8)
  // 台账里这些记录只有这个写入口写得了（占不到第二次）。
  const write = ledger.claimAdapter('replay')
  const specCache = new Map<string, InstrumentSpec>()
  const commissions = new Map<string, { rate: Dec; perUnit: Dec }>()
  const venue = createReplayVenue({
    port: deps.replay,
    token,
    specOf: (instrument) => {
      const spec = specCache.get(instrument)
      return spec ? { tickSize: spec.tickSize, qtyStep: spec.qtyStep } : null
    },
  })
  const venues: Venue[] = [venue]

  // ---- 锁 ----

  let memoryLock = false
  const readLock = (): boolean => {
    try {
      const stored = storage.getItem(TRADE_LOCK_KEY)
      return stored === null ? memoryLock : stored === '1'
    } catch {
      return memoryLock
    }
  }
  const store = createStore<GatewayState>({ locked: readLock(), pending: [], version: 0 })
  const bump = (patch: Partial<GatewayState> = {}) =>
    store.setState((current) => ({ ...current, ...patch, version: current.version + 1 }))
  /** 每次要用锁都现读存储（别的标签页刚改的也算数），并让界面跟上。 */
  const isLocked = (): boolean => {
    const locked = readLock()
    if (locked !== store.state.locked) bump({ locked })
    return locked
  }
  const lockedResult = () => reject('locked', '交易已锁定：先在顶栏解锁')

  // ---- 读台账 ----

  const accountOf = (id: unknown): Account | undefined =>
    typeof id === 'string' ? (ledger.queryAll({ kind: 'accounts' }) as Account[]).find((a) => a.id === id) : undefined
  const ordersOf = (accountId?: string): Order[] => ledger.queryAll({ kind: 'orders', account: accountId }) as Order[]
  const orderOf = (id: unknown): Order | undefined =>
    typeof id === 'string' ? ordersOf().find((order) => order.id === id) : undefined
  const isLiveOrder = (order: Order) => order.state === 'working' || order.state === 'partial'
  const venueFor = (account: Account): Venue | undefined => venues.find((item) => item.source === account.source)

  function ensureSpec(instrument: string): InstrumentSpec | null {
    const cached = specCache.get(instrument)
    if (cached) return cached
    let spec = (ledger.queryAll({ kind: 'instruments' }) as InstrumentSpec[]).find((item) => item.ref === instrument)
    if (!spec) {
      const input = deps.specFor(instrument)
      if (!input) return null
      if (!write({ type: 'instrument.upsert', spec: input }).ok) return null
      spec = (ledger.queryAll({ kind: 'instruments' }) as InstrumentSpec[]).find((item) => item.ref === instrument)
    }
    if (spec) specCache.set(instrument, spec)
    return spec ?? null
  }

  const netQty = (accountId: string, instrument: string): string =>
    ledger
      .derive()
      .positions(accountId)
      .find((row) => row.instrument === instrument && row.leg === 'net')?.qty ?? '0'

  // ---- 校验 ----

  function priceOf(value: unknown, field: string, spec: InstrumentSpec): string | GatewayResult {
    const price = normalize(value)
    if (price === null || !parseDec(price)!.gt(0)) return reject('invalid', `${field} 要是大于 0 的十进制字符串`)
    if (!isMultiple(parseDec(price)!, parseDec(spec.tickSize)!))
      return reject('invalid', `${field} ${price} 不是最小价位 ${spec.tickSize} 的整数倍`)
    return price
  }

  /** 把请求校验成可以下的单；不写任何东西。 */
  function prepare(request: unknown): Prepared | GatewayResult {
    if (!isRecord(request)) return reject('invalid', '下单请求不是对象')
    const account = accountOf(request.account)
    if (!account) return reject('account', '没有这个账户')
    if (account.archivedAt !== null) return reject('account', `账户「${account.name}」已归档`)
    const target = venueFor(account)
    if (!target)
      return reject(
        'venue',
        account.source === 'manual' || account.source === 'import'
          ? `账户「${account.name}」是${account.source === 'manual' ? '手工' : '导入'}账户，只记已经发生的事，不能下单`
          : `${account.source} 账户还没有接场所`,
      )
    if (request.venue !== undefined && request.venue !== target.id)
      return reject(
        'venue',
        `账户「${account.name}」（${account.source}）只能用 ${target.id} 场所，不能用 ${typeof request.venue === 'string' ? request.venue : '?'}`,
      )
    const usable = target.check(account)
    if (!usable.ok) return reject(usable.code, usable.message)

    if (typeof request.instrument !== 'string' || request.instrument.length === 0 || request.instrument.length > 64)
      return reject('invalid', '缺品种')
    const spec = ensureSpec(request.instrument)
    if (!spec) return reject('unknown', `不认得品种 ${request.instrument}`)
    if (request.side !== 'buy' && request.side !== 'sell') return reject('invalid', 'side 是 buy 或 sell')
    const type = request.type as OrderType
    if (!['market', 'limit', 'stop', 'stop_limit'].includes(type)) return reject('invalid', 'type 不合法')

    const qty = normalize(request.qty)
    if (qty === null || !parseDec(qty)!.gt(0)) return reject('invalid', 'qty 要是大于 0 的十进制字符串')
    if (!isMultiple(parseDec(qty)!, parseDec(spec.qtyStep)!))
      return reject('invalid', `qty ${qty} 不是数量步长 ${spec.qtyStep} 的整数倍`)

    const blank = (value: unknown) => value === undefined || value === null
    let price: string | null = null
    let stopPrice: string | null = null
    if (type === 'limit' || type === 'stop_limit') {
      const checked = priceOf(request.price, 'price', spec)
      if (typeof checked !== 'string') return checked
      price = checked
    } else if (!blank(request.price)) return reject('invalid', `${type} 单没有限价`)
    if (type === 'stop' || type === 'stop_limit') {
      const checked = priceOf(request.stopPrice, 'stopPrice', spec)
      if (typeof checked !== 'string') return checked
      stopPrice = checked
    } else if (!blank(request.stopPrice)) return reject('invalid', `${type} 单没有触发价`)

    let takeProfit: string | null = null
    let stopLoss: string | null = null
    if (!blank(request.takeProfit) || !blank(request.stopLoss)) {
      if (!blank(request.takeProfit)) {
        const checked = priceOf(request.takeProfit, 'takeProfit', spec)
        if (typeof checked !== 'string') return checked
        takeProfit = checked
      }
      if (!blank(request.stopLoss)) {
        const checked = priceOf(request.stopLoss, 'stopLoss', spec)
        if (typeof checked !== 'string') return checked
        stopLoss = checked
      }
      // 参照价：限价单用限价，止损单用触发价，市价单用最新价（还没有就只检查大于 0）。
      const reference = price ?? stopPrice ?? target.lastPrice(account, request.instrument)
      if (reference !== null) {
        const ref = dec(reference)
        const buy = request.side === 'buy'
        if (takeProfit !== null && (buy ? !dec(takeProfit).gt(ref) : !dec(takeProfit).lt(ref)))
          return reject('invalid', `止盈价要${buy ? '高于' : '低于'}入场价 ${reference}`)
        if (stopLoss !== null && (buy ? !dec(stopLoss).lt(ref) : !dec(stopLoss).gt(ref)))
          return reject('invalid', `止损价要${buy ? '低于' : '高于'}入场价 ${reference}`)
      }
    }

    if (request.comment !== undefined && (typeof request.comment !== 'string' || request.comment.length > MAX_COMMENT))
      return reject('invalid', `comment 不超过 ${MAX_COMMENT} 字`)

    if (ordersOf(account.id).filter(isLiveOrder).length >= MAX_WORKING)
      return reject('invalid', `一个账户最多 ${MAX_WORKING} 张挂单`)

    // 不能做空的品种（现货、股票）：卖出不能超过持仓扣掉已挂的卖单。
    if (request.side === 'sell' && !spec.allowShort) {
      const held = dec(netQty(account.id, request.instrument))
      const resting = ordersOf(account.id)
        .filter((order) => isLiveOrder(order) && order.side === 'sell' && order.instrument === request.instrument)
        .reduce((sum, order) => sum.plus(dec(order.qty)).minus(dec(order.filledQty)), ZERO)
      if (dec(qty).gt(held.minus(resting)))
        return reject('position', `${request.instrument} 不能做空：持仓 ${canon(held)}，已挂卖单 ${canon(resting)}`)
    }
    return {
      account,
      venue: target,
      spec,
      qty,
      price,
      stopPrice,
      takeProfit,
      stopLoss,
      comment: typeof request.comment === 'string' ? request.comment : '',
    }
  }

  // ---- 写台账 ----

  function feeFor(account: Account, spec: InstrumentSpec, price: string, qty: string) {
    const rule = commissions.get(account.id)
    if (!rule) return []
    const amount = dec(price)
      .times(dec(qty))
      .times(dec(spec.contractSize))
      .times(rule.rate)
      .plus(dec(qty).times(rule.perUnit))
    return amount.gt(0) ? [{ kind: 'commission' as const, amount: canon(amount), currency: account.currency }] : []
  }

  /** 把场所的一批动静写进台账：成交 → trade.add，委托状态 → order.update。 */
  function persist(update: VenueUpdate) {
    const byAccount = new Map<string, VenueUpdate['fills']>()
    for (const fill of update.fills) byAccount.set(fill.accountId, [...(byAccount.get(fill.accountId) ?? []), fill])
    for (const [accountId, fills] of byAccount) {
      const account = accountOf(accountId)
      if (!account) continue
      const result = write({
        type: 'trade.add',
        account: accountId,
        trades: fills.map((fill) => ({
          instrument: fill.instrument,
          side: fill.side,
          qty: fill.qty,
          price: fill.price,
          time: fill.time,
          execId: `${fill.orderId}:${fill.index}`,
          orderId: fill.orderId,
          liquidity: fill.liquidity,
          fees: feeFor(account, specCache.get(fill.instrument)!, fill.price, fill.qty),
        })),
      })
      if (!result.ok) log.error('execution', `回放成交没能写进台账：${result.message}`)
    }
    const known = new Map(ordersOf().map((order) => [order.id, order]))
    const updates = update.orders.flatMap((change) => {
      const order = known.get(change.orderId)
      return order && isLiveOrder(order) ? [{ id: change.orderId, patch: patchOf(change) }] : []
    })
    if (updates.length > 0) {
      const result = write({ type: 'order.update', updates })
      if (!result.ok) log.error('execution', `回放委托的状态没能写进台账：${result.message}`)
    }
  }
  const patchOf = (change: VenueOrderChange) => ({
    state: change.state,
    filledQty: change.filledQty,
    avgPrice: change.avgPrice,
    endedAt: change.endedAt,
    ...(change.comment !== undefined ? { comment: change.comment } : {}),
    ...(change.qty !== undefined ? { qty: change.qty } : {}),
    ...(change.price !== undefined ? { price: change.price } : {}),
    ...(change.stopPrice !== undefined ? { stopPrice: change.stopPrice } : {}),
  })
  const stopUpdates = venue.onUpdate(persist)

  // ---- 下单 ----

  /** entry 之后可以跟括号单的出场单；返回入场单的 id。 */
  function submitAll(
    prepared: Prepared,
    entries: { side: Side; type: OrderType; qty: string; price: string | null; stopPrice: string | null }[],
    withBracket: boolean,
  ): GatewayResult {
    const { account, venue: target, takeProfit, stopLoss, comment } = prepared
    const instrument = prepared.spec.ref
    const now = target.now(account)
    if (now === null) return reject('ended', '回放已经结束')
    const [entry] = entries
    const exitSide: Side = entry.side === 'buy' ? 'sell' : 'buy'
    const inputs = [{ ...entry, comment }]
    if (withBracket && takeProfit !== null)
      inputs.push({
        side: exitSide,
        type: 'limit',
        qty: entry.qty,
        price: takeProfit,
        stopPrice: null,
        comment: '括号单：止盈',
      })
    if (withBracket && stopLoss !== null)
      inputs.push({
        side: exitSide,
        type: 'stop',
        qty: entry.qty,
        price: null,
        stopPrice: stopLoss,
        comment: '括号单：止损',
      })
    const added = write({
      type: 'order.add',
      account: account.id,
      orders: inputs.map((input) => ({
        instrument,
        side: input.side,
        type: input.type,
        tif: 'GTC',
        qty: input.qty,
        price: input.price,
        stopPrice: input.stopPrice,
        state: 'working' as const,
        createdAt: now,
        comment: input.comment,
      })),
    })
    if (!added.ok || !added.ids) return reject('ledger', added.ok ? '台账没有返回委托号' : added.message)
    const ids = added.ids
    for (let index = 0; index < inputs.length; index += 1) {
      const input = inputs[index]
      const sent = target.submit(
        {
          id: ids[index],
          accountId: account.id,
          instrument,
          side: input.side,
          type: input.type,
          qty: input.qty,
          price: input.price,
          stopPrice: input.stopPrice,
          parentId: index === 0 ? null : ids[0],
        },
        account,
      )
      if (!sent.ok) {
        // 场所没收：把已经写进台账的这几张标成被拒绝（理由写在备注里），已经交给场所的撤掉。
        for (let done = 0; done < index; done += 1) target.cancel(ids[done], sent.message)
        write({
          type: 'order.update',
          updates: ids.map((id) => ({
            id,
            patch: { state: 'rejected' as const, endedAt: now, comment: `场所拒绝：${sent.message}` },
          })),
        })
        return reject(sent.code, sent.message)
      }
    }
    log.info(
      'execution',
      `${account.name} ${entry.side === 'buy' ? '买' : '卖'} ${entry.qty} ${instrument}（${entry.type}${entry.price ? ` @${entry.price}` : ''}${entry.stopPrice ? ` 触发 ${entry.stopPrice}` : ''}）已提交${inputs.length > 1 ? '，带括号单' : ''}`,
    )
    return { ok: true, id: ids[0], ids }
  }

  type By = 'ui' | 'accepted'
  const allowedBy = (by: unknown): by is By => by === 'ui' || by === 'accepted'
  const actorResult = () => reject('actor', 'Agent 不能直接下单：提交待确认的订单，由人接受后才进 Gateway')

  /** 下单。by 是 'ui'（人在界面上点的）或 'accepted'（Agent 提交、人接受了的）。 */
  function place(request: OrderRequest, by: By): GatewayResult {
    if (!allowedBy(by)) return actorResult()
    if (isLocked()) return lockedResult()
    const prepared = prepare(request)
    if (!('account' in prepared)) return prepared
    return submitAll(
      prepared,
      [
        {
          side: request.side,
          type: request.type,
          qty: prepared.qty,
          price: prepared.price,
          stopPrice: prepared.stopPrice,
        },
      ],
      true,
    )
  }

  function amend(orderId: string, patch: { qty?: string; price?: string; stopPrice?: string }, by: By): GatewayResult {
    if (!allowedBy(by)) return actorResult()
    if (isLocked()) return lockedResult()
    const order = orderOf(orderId)
    if (!order) return reject('unknown', '没有这张委托')
    const account = accountOf(order.accountId)
    if (!account) return reject('account', '没有这个账户')
    const target = venueFor(account)
    if (!target) return reject('venue', '这个账户没有场所')
    const usable = target.check(account)
    if (!usable.ok) return reject(usable.code, usable.message)
    if (!isLiveOrder(order)) return reject('ended', `这张委托已经${order.state}，不能改`)
    if (!target.knows(orderId)) return reject('ended', '场所里没有这张委托（上一次页面留下的），撤掉它')
    const spec = ensureSpec(order.instrument)
    if (!spec) return reject('unknown', '不认得品种')
    const clean: { qty?: string; price?: string; stopPrice?: string } = {}
    if (patch.qty !== undefined) {
      const qty = normalize(patch.qty)
      if (qty === null || !parseDec(qty)!.gt(0) || !isMultiple(parseDec(qty)!, parseDec(spec.qtyStep)!))
        return reject('invalid', 'qty 要是大于 0、符合数量步长的十进制字符串')
      clean.qty = qty
    }
    for (const field of ['price', 'stopPrice'] as const) {
      if (patch[field] === undefined) continue
      const checked = priceOf(patch[field], field, spec)
      if (typeof checked !== 'string') return checked
      clean[field] = checked
    }
    if (Object.keys(clean).length === 0) return reject('invalid', '没有要改的')
    const result = target.amend(orderId, clean)
    if (!result.ok) return reject(result.code, result.message)
    if (result.update) persist(result.update)
    return { ok: true, id: orderId }
  }

  function cancel(orderId: string, by: By): GatewayResult {
    if (!allowedBy(by)) return actorResult()
    if (isLocked()) return lockedResult()
    const order = orderOf(orderId)
    if (!order) return reject('unknown', '没有这张委托')
    if (!isLiveOrder(order)) return reject('ended', `这张委托已经${order.state}`)
    const account = accountOf(order.accountId)
    const target = account ? venueFor(account) : undefined
    if (!account || !target) return reject('venue', '这个账户没有场所')
    const result = target.cancel(orderId)
    if (result === null) {
      // 场所不认得：刷新页面前上一段回放留下的挂单。绑的回放确实不在了才收尾（标成过期），在的话不能替场所撒谎。
      if (target.check(account).ok) return reject('unknown', '场所里没有这张委托')
      write({
        type: 'order.update',
        updates: [
          { id: orderId, patch: { state: 'expired', endedAt: order.createdAt, comment: '回放已经不在，标为过期' } },
        ],
      })
      return { ok: true, id: orderId, message: '回放已经不在，这张挂单标为过期' }
    }
    if (!result.ok) return reject(result.code, result.message)
    if (result.update) persist(result.update)
    return { ok: true, id: orderId }
  }

  function cancelAll(accountId: string, instrument: string | undefined, by: By): GatewayResult {
    if (!allowedBy(by)) return actorResult()
    if (isLocked()) return lockedResult()
    const live = ordersOf(accountId).filter(
      (order) => isLiveOrder(order) && (!instrument || order.instrument === instrument),
    )
    let canceled = 0
    for (const order of live) if (cancel(order.id, by).ok) canceled += 1
    return { ok: true, message: `撤了 ${canceled} 张` }
  }

  /** 平仓（TradingView 的叉号、ATAS 的 Flatten）：撤掉这个品种的挂单，再用市价单平掉持仓；反手是平掉再反向开同样多。 */
  function close(accountId: string, instrument: string, by: By, reverse = false): GatewayResult {
    if (!allowedBy(by)) return actorResult()
    if (isLocked()) return lockedResult()
    const account = accountOf(accountId)
    if (!account) return reject('account', '没有这个账户')
    const held = dec(netQty(accountId, instrument))
    if (held.isZero()) return reject('position', `${instrument} 没有持仓`)
    if (reverse && ensureSpec(instrument)?.allowShort === false)
      return reject('position', `${instrument} 不能做空，没有反手`)
    const side: Side = held.gt(0) ? 'sell' : 'buy'
    const request = {
      account: accountId,
      instrument,
      side,
      type: 'market' as const,
      qty: canon(reverse ? held.abs().times(2) : held.abs()),
      comment: reverse ? '反手' : '平仓',
    }
    // 先撤单：挂着的卖单会占掉不能做空的品种的额度；撤单时锁、场所也都过一遍。
    for (const order of ordersOf(accountId).filter((item) => isLiveOrder(item) && item.instrument === instrument))
      cancel(order.id, by)
    const prepared = prepare(request)
    if (!('account' in prepared)) return prepared
    return submitAll(prepared, [{ side, type: 'market', qty: prepared.qty, price: null, stopPrice: null }], false)
  }

  // ---- Agent 的待确认订单 ----

  function submitPending(request: OrderRequest, note: string): GatewayResult {
    if (isLocked()) return lockedResult()
    const prepared = prepare(request)
    if (!('account' in prepared)) return prepared
    if (typeof note !== 'string' || note.length > MAX_COMMENT) return reject('invalid', `理由不超过 ${MAX_COMMENT} 字`)
    if (store.state.pending.filter((item) => item.state === 'pending').length >= MAX_PENDING)
      return reject('invalid', `待确认的订单最多 ${MAX_PENDING} 张，先处理掉一些`)
    const id = `p-${newId().slice(0, 8)}`
    const item: PendingOrder = {
      id,
      request: structuredClone(request),
      note,
      submittedAt: Date.now(),
      state: 'pending',
      outcome: '',
    }
    bump({ pending: [...store.state.pending, item].slice(-MAX_PENDING * 2) })
    log.info('execution', `Agent 提交了一张待确认的订单（${id}）：${request.side} ${request.qty} ${request.instrument}`)
    return { ok: true, id, message: '已提交，等人确认后才会下单' }
  }

  const resolvePending = (id: string, patch: Pick<PendingOrder, 'state' | 'outcome'>) =>
    bump({ pending: store.state.pending.map((item) => (item.id === id ? { ...item, ...patch } : item)) })

  /** 人接受一张待确认的订单：现在才进 Gateway，锁、场所、校验都在这时重新过一遍。 */
  function acceptPending(id: string): GatewayResult {
    const item = store.state.pending.find((entry) => entry.id === id)
    if (!item || item.state !== 'pending') return reject('unknown', '没有这张待确认的订单')
    if (isLocked()) return lockedResult()
    const request: OrderRequest = {
      ...item.request,
      comment: `Agent 提交，人工确认${item.note ? `：${item.note}` : ''}`.slice(0, MAX_COMMENT),
    }
    const result = place(request, 'accepted')
    resolvePending(
      id,
      result.ok ? { state: 'accepted', outcome: '已下单' } : { state: 'rejected', outcome: result.message },
    )
    return result
  }

  function rejectPending(id: string): GatewayResult {
    const item = store.state.pending.find((entry) => entry.id === id)
    if (!item || item.state !== 'pending') return reject('unknown', '没有这张待确认的订单')
    resolvePending(id, { state: 'rejected', outcome: '人拒绝了' })
    return { ok: true }
  }

  // ---- 回放账户 ----

  function openReplayAccount(input: ReplayAccountInput): GatewayResult {
    const ref = venue.bindRef()
    if (ref === null) return reject('ended', '没有在回放：先开始回放，再开回放账户')
    const slippageTicks = input.slippageTicks ?? DEFAULT_VENUE_CONFIG.slippageTicks
    if (!Number.isInteger(slippageTicks) || slippageTicks < 0 || slippageTicks > 100)
      return reject('invalid', 'slippageTicks 是 0 到 100 的整数')
    const rate = normalize(input.commissionRate ?? '0')
    const perUnit = normalize(input.commissionPerUnit ?? '0')
    if (rate === null || perUnit === null || parseDec(rate)!.lt(0) || parseDec(perUnit)!.lt(0))
      return reject('invalid', '佣金要是不小于 0 的十进制字符串')
    const cash = input.initialCash === undefined ? null : normalize(input.initialCash)
    if (input.initialCash !== undefined && (cash === null || !parseDec(cash)!.gt(0)))
      return reject('invalid', '起始资金要是大于 0 的十进制字符串')
    const created = write({
      type: 'account.create',
      name: input.name,
      currency: input.currency,
      source: 'replay',
      positionMode: 'netting',
      external: { provider: 'replay', ref },
    })
    if (!created.ok || !created.id) return reject('ledger', created.ok ? '台账没有返回账户号' : created.message)
    const config: AccountVenueConfig = {
      slippageTicks,
      limitTouchFills: input.limitTouchFills ?? DEFAULT_VENUE_CONFIG.limitTouchFills,
    }
    venue.configure(created.id, config)
    commissions.set(created.id, { rate: dec(rate), perUnit: dec(perUnit) })
    if (cash !== null) {
      const account = accountOf(created.id)
      const time = account ? venue.now(account) : null
      const deposited = write({
        type: 'cashflow.add',
        account: created.id,
        cashflows: [
          { time: time ?? Date.now(), kind: 'deposit', currency: input.currency, amount: cash, note: '回放初始资金' },
        ],
      })
      if (!deposited.ok) log.warn('execution', `起始资金没能记进台账：${deposited.message}`)
    }
    log.info('execution', `开了回放账户「${input.name}」`)
    return { ok: true, id: created.id }
  }

  // ---- 读 ----

  function positions(accountId?: string): PositionView[] {
    return ledger
      .derive()
      .positions(accountId)
      .map((row) => {
        const account = accountOf(row.accountId)
        const target = account ? venueFor(account) : undefined
        const last = account && target ? target.lastPrice(account, row.instrument) : null
        return {
          accountId: row.accountId,
          instrument: row.instrument,
          qty: row.qty,
          avgPrice: row.avgPrice,
          realizedPnl: row.realizedPnl,
          fees: row.fees,
          last,
          unrealized: ledger.derive().unrealized(row.accountId, row.instrument, last),
        }
      })
  }

  return {
    store,
    /** 锁的状态：Agent 与界面都读这个。 */
    isLocked,
    /** 开 / 关全局交易锁（只给界面；Agent 没有这个入口）。 */
    setLocked(locked: boolean) {
      memoryLock = locked
      try {
        storage.setItem(TRADE_LOCK_KEY, locked ? '1' : '0')
      } catch {
        /* 存储不可用时只在本次会话里锁 */
      }
      bump({ locked: readLock() })
      log.info('execution', locked ? '交易已锁定' : '交易已解锁')
    },
    /** 别的标签页改了锁（storage 事件）时让界面跟上。 */
    refreshLock: () => void isLocked(),
    place,
    amend,
    cancel,
    cancelAll,
    close: (accountId: string, instrument: string, by: By) => close(accountId, instrument, by),
    reverse: (accountId: string, instrument: string, by: By) => close(accountId, instrument, by, true),
    submitPending,
    acceptPending,
    rejectPending,
    openReplayAccount,
    positions,
    /** 把请求校验一遍但不下单（界面做预检用）。 */
    check: (request: OrderRequest): GatewayResult => {
      const prepared = prepare(request)
      return 'account' in prepared ? { ok: true } : prepared
    },
    dispose() {
      stopUpdates()
      venue.dispose()
    },
  }
}

export type ExecutionGateway = ReturnType<typeof createGateway>
