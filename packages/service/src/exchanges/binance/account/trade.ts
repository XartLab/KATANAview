// SPDX-License-Identifier: AGPL-3.0-only
// 币安的下单口子（TradePort）：现货与 U 本位合约的下单、改单、撤单、按号查。只有场所（经网关）和急停直连调它。
// 合约的条件单（止损、止损限价）走 algoOrder 那一套，触发以后才变成普通委托；现货的条件单就是普通委托的一种。
// 改单：合约的限价单原地改。别的币安都不能原地改价，换一张新的：
//   现货用 cancelReplace（撤成了才下新的）；
//   合约只减仓的条件单先挂新的再撤旧的，保护不断；会开仓的先撤旧的，不能两张同时在。
import { retryClock, type RetryClock } from '../../retry-clock.ts'
import { BINANCE_RULES } from '../rules.ts'
import type { TradeOutcome } from '../../direct.ts'
import type { AmendOutcome, FoundOrder, OrderKey, PlaceOrder, TradePort } from '../../async-venue.ts'
import { parseRef } from '../symbols.ts'
import type { ClientIds } from './client-ids.ts'
import { orderIdOf, rawIdOf, stateOf, type AlgoRaw, type PerpOrderRaw, type SpotOrderRaw } from './mapping.ts'
import { TIMEOUT_MS, type Params, type PrivateRest } from './rest.ts'

/* oxlint-disable katana-i18n/no-cjk-literal -- 这里的中文写进委托备注，是存档文字，不随界面语言变 */

/** 币安说没有这张单：查单 -2013，撤单 -2011。 */
const MISSING = new Set(['-2013', '-2011'])
const STATE = { live: 'working', partially_filled: 'partial', filled: 'filled', canceled: 'canceled' } as const
const stateIn = (status: string): FoundOrder['state'] =>
  status === 'REJECTED' ? 'rejected' : STATE[stateOf(status) as keyof typeof STATE]

const rejected = (message: string) => ({ kind: 'rejected' as const, code: 'katana', message })

/** 没回话的下单隔多久问一次在不在；多出来的单没撤掉隔多久再撤、最多撤几次（撤几次同 direct-engine.ts 的 ROUNDS）。 */
const ASK_MS = 1_000
const SURPLUS_TRIES = 3
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

/** 换单换出来的多余的一张：条件单按客户端号撤，普通委托有委托号就按委托号。 */
export type SurplusOrder = {
  product: 'spot' | 'perp'
  symbol: string
  clientId: string
  algo: boolean
  orderId?: string
}

export type BinanceTrade = TradePort & {
  /** 撤掉多出来的那张：旧单在被换掉以前先成交了，或换完以后旧的还挂着。 */
  cancelSurplus(order: SurplusOrder): Promise<void>
  /** 急停：正在换的会开仓的单，旧的撤了就不再挂新的，已经挂上的撤掉。返回有没有正在换的。 */
  halt(): boolean
  /** 等正在换的都办完。 */
  settled(): Promise<void>
}

/** 正在换的一张；halted 是中途要停手（人撤单、急停），dropped 是停了手、这张单已经没有了。 */
type Swap = { halted: boolean; dropped: boolean; done: Promise<unknown> }

export function createBinanceTrade(options: {
  spot: PrivateRest
  perp: PrivateRest
  ids: ClientIds
  /** 不知道换成了没有：重新读一遍账户。 */
  reread: () => void
  log: (message: string) => void
  clock?: RetryClock
}): BinanceTrade {
  const { now, after } = options.clock ?? retryClock
  const { spot, perp, ids } = options
  const swaps = new Map<string, Swap>()
  /** 换过以后可能还挂着的旧单：撤这张委托时一起撤。 */
  const loose = new Map<string, Set<string>>()
  const loosen = (base: string, clientId: string) =>
    void loose.set(base, new Set([...(loose.get(base) ?? []), clientId]))

  /** 还没回话的条件单：改它要等它挂上，不然去查会当成不在了。 */
  const placing = new Map<string, Promise<unknown>>()

  const target = (instrument: string) => parseRef(instrument)
  /**
   * 有委托号就按委托号：别的电脑上下的单，客户端号不是我们算得出来的。
   * 换过单的例外，按最新那张的客户端号找：拿改单以前记下的委托号去撤，撤到的是旧的那张。
   * 合约条件单触发出来的那张没有我们的号，也只能按委托号。
   */
  const plainId = (key: OrderKey): Params => {
    const current = ids.current(key.clientId)
    const triggered = key.stop && target(key.instrument)?.product === 'perp'
    return key.exchangeId && (triggered || current === key.clientId)
      ? { orderId: rawIdOf(key.exchangeId) }
      : { origClientOrderId: current }
  }
  /** 合约的条件单还没触发：触发以后有了普通委托号，就按普通委托办。 */
  const isAlgo = (key: OrderKey) => key.stop && !key.exchangeId && target(key.instrument)?.product === 'perp'

  function perpTif(order: Pick<PlaceOrder, 'tif'>) {
    return order.tif === 'IOC' || order.tif === 'FOK' ? order.tif : order.tif === 'post_only' ? 'GTX' : 'GTC'
  }
  const perpSide = (order: Pick<PlaceOrder, 'posSide' | 'reduceOnly'>): Params =>
    // 双向持仓由 positionSide 指明平哪条腿，不能再带 reduceOnly（New Order 的说明）
    order.posSide ? { positionSide: order.posSide.toUpperCase() } : order.reduceOnly ? { reduceOnly: true } : {}

  async function placeAlgo(symbol: string, order: PlaceOrder, clientId: string) {
    const limit = order.type === 'stop_limit'
    return perp.trade<AlgoRaw>('POST', '/fapi/v1/algoOrder', {
      algoType: 'CONDITIONAL',
      symbol,
      side: order.side.toUpperCase(),
      type: limit ? 'STOP' : 'STOP_MARKET',
      quantity: order.qty,
      triggerPrice: order.stopPrice ?? undefined,
      workingType: order.triggerPxType === 'mark' ? 'MARK_PRICE' : 'CONTRACT_PRICE',
      ...(limit ? { price: order.price ?? undefined, timeInForce: perpTif(order) } : {}),
      ...perpSide(order),
      clientAlgoId: clientId,
    })
  }
  const spotBody = (
    symbol: string,
    order: Pick<PlaceOrder, 'side' | 'type' | 'qty' | 'price' | 'stopPrice' | 'tif'>,
  ) => {
    const { type } = order
    const maker = type === 'limit' && order.tif === 'post_only'
    const priced = type === 'limit' || type === 'stop_limit'
    const tif = order.tif === 'IOC' || order.tif === 'FOK' ? order.tif : 'GTC'
    return {
      symbol,
      side: order.side.toUpperCase(),
      type:
        type === 'market'
          ? 'MARKET'
          : type === 'stop'
            ? 'STOP_LOSS'
            : type === 'stop_limit'
              ? 'STOP_LOSS_LIMIT'
              : maker
                ? 'LIMIT_MAKER'
                : 'LIMIT',
      quantity: order.qty,
      ...(priced ? { price: order.price ?? undefined } : {}),
      ...(priced && !maker ? { timeInForce: tif } : {}),
      ...(type === 'stop' || type === 'stop_limit' ? { stopPrice: order.stopPrice ?? undefined } : {}),
      newOrderRespType: 'ACK',
    } satisfies Params
  }

  async function place(order: PlaceOrder): Promise<TradeOutcome<{ exchangeId: string }>> {
    const found = target(order.instrument)
    if (!found) return rejected(`不是币安的品种：${order.instrument}`)
    const { product, symbol } = found
    if (product === 'spot') {
      if (order.triggerPxType && order.triggerPxType !== 'last') return rejected('现货的条件单只能按最新价触发')
      const outcome = await spot.trade<SpotOrderRaw>('POST', '/api/v3/order', {
        ...spotBody(symbol, order),
        newClientOrderId: order.clientId,
      })
      return outcome.kind === 'ok'
        ? { kind: 'ok', data: { exchangeId: orderIdOf(product, symbol, outcome.data.orderId) } }
        : outcome
    }
    if (order.stop) {
      const sent = placeAlgo(symbol, order, order.clientId)
      placing.set(
        order.clientId,
        sent.catch(() => {}),
      )
      const outcome = await sent.finally(() => placing.delete(order.clientId))
      return outcome.kind === 'ok'
        ? { kind: 'ok', data: { exchangeId: orderIdOf(product, symbol, `a${outcome.data.algoId}`) } }
        : outcome
    }
    const outcome = await perp.trade<PerpOrderRaw>('POST', '/fapi/v1/order', {
      symbol,
      side: order.side.toUpperCase(),
      type: order.type === 'market' ? 'MARKET' : 'LIMIT',
      quantity: order.qty,
      ...(order.type === 'market' ? {} : { price: order.price ?? undefined, timeInForce: perpTif(order) }),
      ...perpSide(order),
      newClientOrderId: order.clientId,
      newOrderRespType: 'ACK',
    })
    return outcome.kind === 'ok'
      ? { kind: 'ok', data: { exchangeId: orderIdOf(product, symbol, outcome.data.orderId) } }
      : outcome
  }

  const cancelAlgo = (clientAlgoId: string) =>
    perp.trade<{ algoId: number }>('DELETE', '/fapi/v1/algoOrder', { clientAlgoId })

  async function cancel(key: OrderKey): Promise<TradeOutcome<unknown>> {
    const found = target(key.instrument)
    if (!found) return rejected(`不是币安的品种：${key.instrument}`)
    const { product, symbol } = found
    const swap = key.clientId ? swaps.get(key.clientId) : undefined
    if (swap) {
      // 正在换单：等它停下来再撤，不然新的那张会在撤完以后才挂上
      swap.halted = true
      await swap.done
      if (swap.dropped) return { kind: 'ok', data: null }
    }
    if (isAlgo(key)) {
      const current = ids.current(key.clientId)
      const old = [...(loose.get(key.clientId) ?? [])].filter((clientId) => clientId !== current)
      for (const clientId of old) {
        const outcome = await cancelAlgo(clientId)
        if (outcome.kind !== 'ok' && !(outcome.kind === 'rejected' && MISSING.has(outcome.code))) return outcome
        loose.get(key.clientId)?.delete(clientId)
      }
      const outcome = await cancelAlgo(current)
      // 撤的时候正好触发了：撤触发出来的那张
      if (outcome.kind !== 'rejected' || !MISSING.has(outcome.code)) return outcome
      const now = await algoOf(key)
      return now.kind === 'ok' && Number(now.data?.actualOrderId) > 0
        ? perp.trade('DELETE', '/fapi/v1/order', { symbol, orderId: String(now.data!.actualOrderId) })
        : outcome
    }
    return product === 'spot'
      ? spot.trade('DELETE', '/api/v3/order', { symbol, ...plainId(key) })
      : perp.trade('DELETE', '/fapi/v1/order', { symbol, ...plainId(key) })
  }

  /** 没有这张是 null。 */
  const orNull = <T>(outcome: TradeOutcome<T>): TradeOutcome<T | null> =>
    outcome.kind === 'rejected' && MISSING.has(outcome.code) ? { kind: 'ok', data: null } : outcome
  const algoBy = async (clientAlgoId: string) =>
    orNull(await perp.trade<AlgoRaw>('GET', '/fapi/v1/algoOrder', { clientAlgoId }))
  const spotBy = async (symbol: string, origClientOrderId: string) =>
    orNull(await spot.trade<SpotOrderRaw>('GET', '/api/v3/order', { symbol, origClientOrderId }))
  const algoOf = (key: OrderKey) => algoBy(ids.current(key.clientId))

  /**
   * 发出去没回话的到底成了没有：问到了就是成了；过了币安还会收它的时限还没有，就是没成；一直问不到是 'unknown'。
   */
  async function landed<T>(sentAt: number, ask: () => Promise<TradeOutcome<T | null>>): Promise<T | null | 'unknown'> {
    const until = sentAt + BINANCE_RULES.live.landsMs
    for (;;) {
      const at = now()
      const got = await ask()
      if (got.kind === 'ok' && got.data !== null) return got.data
      if (got.kind === 'ok' && at >= until) return null
      if (at >= until + TIMEOUT_MS) return 'unknown'
      await new Promise<void>((resolve) => after(at < until ? Math.min(ASK_MS, until - at) : ASK_MS, resolve))
    }
  }

  async function find(key: OrderKey): Promise<TradeOutcome<FoundOrder | null>> {
    const found = target(key.instrument)
    if (!found) return { kind: 'ok', data: null }
    const { product, symbol } = found
    let params = plainId(key)
    if (isAlgo(key)) {
      const outcome = await algoOf(key)
      if (outcome.kind !== 'ok') return outcome
      const algo = outcome.data
      if (!algo) return { kind: 'ok', data: null }
      if (!(Number(algo.actualOrderId) > 0)) {
        const state =
          algo.algoStatus === 'NEW'
            ? 'working'
            : algo.algoStatus === 'CANCELED'
              ? 'canceled'
              : algo.algoStatus === 'REJECTED' || algo.algoStatus === 'EXPIRED'
                ? 'rejected'
                : 'triggered'
        return {
          kind: 'ok',
          data: {
            exchangeId: null,
            state,
            filledQty: '0',
            avgPrice: null,
            updatedAt: algo.updateTime,
            terms: { qty: algo.quantity, price: algo.price ?? null, stopPrice: algo.triggerPrice ?? null },
          },
        }
      }
      params = { orderId: String(algo.actualOrderId) }
    }
    const outcome =
      product === 'spot'
        ? await spot.trade<SpotOrderRaw>('GET', '/api/v3/order', { symbol, ...params })
        : await perp.trade<PerpOrderRaw>('GET', '/fapi/v1/order', { symbol, ...params })
    if (outcome.kind === 'rejected' && MISSING.has(outcome.code)) return { kind: 'ok', data: null }
    if (outcome.kind !== 'ok') return outcome
    const raw = outcome.data
    const filled = Number(raw.executedQty) > 0
    const avg = 'avgPrice' in raw ? raw.avgPrice : averageText(raw.cummulativeQuoteQty, raw.executedQty)
    return {
      kind: 'ok',
      data: {
        exchangeId: orderIdOf(product, symbol, raw.orderId),
        state: stateIn(raw.status),
        filledQty: raw.executedQty,
        avgPrice: filled && Number(avg) > 0 ? avg : null,
        updatedAt: raw.updateTime,
        terms: { qty: raw.origQty, price: raw.price, stopPrice: raw.stopPrice ?? null },
      },
    }
  }

  type Next = { qty: string; price: string | null; stopPrice: string | null }
  type Place = PlaceOrder & { filledQty: string }

  async function amend(order: Place, next: Next): Promise<AmendOutcome> {
    const found = target(order.instrument)
    if (!found) return rejected(`不是币安的品种：${order.instrument}`)
    const { product, symbol } = found
    if (product === 'perp' && !order.stop) {
      if (order.type !== 'limit') return rejected('币安只能改限价单')
      const outcome = await perp.trade<PerpOrderRaw>('PUT', '/fapi/v1/order', {
        symbol,
        side: order.side.toUpperCase(),
        quantity: next.qty,
        price: next.price ?? undefined,
        ...plainId(order),
      })
      return outcome.kind === 'ok' ? { kind: 'ok', data: {} } : outcome
    }
    if (product === 'perp' && order.exchangeId) return rejected('已经触发了，改不了')
    // 换单以后已成交的那部分就跟丢了
    if (Number(order.filledQty) > 0) return rejected('已经成交了一部分，币安不能原地改：撤掉重下')
    if (!order.clientId) return rejected('别处下的单币安不能原地改：撤掉重下')
    if (swaps.has(order.clientId)) return rejected('上一次改单还没办完')
    const swap: Swap = { halted: false, dropped: false, done: Promise.resolve() }
    swaps.set(order.clientId, swap)
    const run = (
      product === 'spot' ? swapSpot(symbol, order, next, swap) : swapAlgo(symbol, order, next, swap)
    ).finally(() => swaps.delete(order.clientId))
    swap.done = run.catch(() => {})
    return run
  }

  /** 换单的收尾。 */
  const lostWith = (swap: Swap, message: string): AmendOutcome => {
    swap.dropped = true
    options.reread()
    return { kind: 'lost', message }
  }
  const HALTED = '改到一半要停手，没有挂新的'

  async function swapSpot(symbol: string, order: Place, next: Next, swap: Swap): Promise<AmendOutcome> {
    const old = ids.current(order.clientId)
    const turn = ids.next(order.clientId)
    try {
      const sentAt = now()
      const outcome = await spot.trade<{
        cancelResponse?: { executedQty?: string }
        newOrderResponse?: { orderId?: number }
      }>('POST', '/api/v3/order/cancelReplace', {
        ...spotBody(symbol, { ...order, ...next }),
        cancelReplaceMode: 'STOP_ON_FAILURE',
        cancelOrigClientOrderId: old,
        newClientOrderId: turn.clientId,
      })
      let orderId: number | undefined
      let filled = 0
      if (outcome.kind === 'ok') {
        orderId = outcome.data.newOrderResponse?.orderId
        filled = Number(outcome.data.cancelResponse?.executedQty ?? 0)
      } else if (outcome.kind === 'rejected') {
        // 旧的撤了、新的没下成是 -2021；-2022 和别的是两样都没成，旧单还在，退回它的号
        turn.undo()
        if (outcome.code === '-2021') return lostWith(swap, outcome.message)
        options.reread()
        return outcome
      } else {
        const made = await landed(sentAt, () => spotBy(symbol, turn.clientId))
        const before = made === 'unknown' ? null : await spotBy(symbol, old)
        // 问不到：留着新号，重新读账户时以读到的最新一张为准
        if (made === 'unknown' || before?.kind !== 'ok') {
          options.reread()
          return outcome
        }
        if (made === null) {
          turn.undo()
          if (before.data?.status === 'CANCELED') return lostWith(swap, outcome.message)
          options.reread()
          return rejected(`没有回话，查过了，没有改成（${outcome.message}）`)
        }
        orderId = made.orderId
        filled = Number(before.data?.executedQty ?? 0)
      }
      // 新单按改后的总数下的：旧单在撤掉以前成交过的那部分会多出来
      if (filled > 0 || (swap.halted && order.side === 'buy')) {
        const gone = await spot.trade('DELETE', '/api/v3/order', { symbol, origClientOrderId: turn.clientId })
        if (gone.kind === 'ok')
          return lostWith(swap, filled > 0 ? `旧单在改的时候先成交了 ${filled}，新的已撤，剩下的要重新下` : HALTED)
        options.reread()
        const why = `新的那张要撤，没撤掉（${gone.message}），请到币安看`
        return { kind: 'ok', data: orderId ? { exchangeId: orderIdOf('spot', symbol, orderId) } : {}, note: why }
      }
      return { kind: 'ok', data: orderId ? { exchangeId: orderIdOf('spot', symbol, orderId) } : {} }
    } finally {
      turn.done()
    }
  }

  async function swapAlgo(symbol: string, order: Place, next: Next, swap: Swap): Promise<AmendOutcome> {
    // 在哪条腿上、是不是只减仓以币安现在挂着的那张为准：台账的委托里不记腿
    await placing.get(order.clientId)
    const standing = await algoOf(order)
    if (standing.kind !== 'ok') return standing
    if (standing.data?.algoStatus !== 'NEW') {
      options.reread()
      return rejected('这张条件单已经不在了（触发了或撤了），改不了')
    }
    const { positionSide } = standing.data
    const revised: PlaceOrder = {
      ...order,
      ...next,
      posSide: positionSide === 'LONG' ? 'long' : positionSide === 'SHORT' ? 'short' : null,
      reduceOnly: standing.data.reduceOnly === true,
    }
    /** 平仓方向的：多挂一张也平不过头。 */
    const closes = revised.posSide
      ? (revised.posSide === 'long') === (order.side === 'sell')
      : revised.reduceOnly === true
    if (swap.halted && !closes) return rejected('要撤这张单，没有改')
    const old = ids.current(order.clientId)
    const turn = ids.next(order.clientId)
    /** 挂新的；没回话的问到底。'unknown' 是一直问不到。 */
    async function put(): Promise<{ kind: 'ok' } | { kind: 'failed'; message: string; code: string } | 'unknown'> {
      const sentAt = now()
      const outcome = await placeAlgo(symbol, revised, turn.clientId)
      if (outcome.kind === 'ok') return outcome
      if (outcome.kind === 'rejected') return { ...outcome, kind: 'failed' }
      const made = await landed(sentAt, () => algoBy(turn.clientId))
      if (made === 'unknown') return made
      return made
        ? { kind: 'ok' }
        : { kind: 'failed', code: 'katana', message: `没有回话，查过了，没有挂上（${outcome.message}）` }
    }
    const UNKNOWN = { kind: 'unknown', message: '一直没查到换成了没有' } as const
    try {
      if (closes) {
        const made = await put()
        if (made === 'unknown') {
          // 两张都可能挂着：撤的时候都要撤到
          loosen(order.clientId, old)
          options.reread()
          return UNKNOWN
        }
        if (made.kind === 'failed') {
          turn.undo()
          options.reread()
          return { ...made, kind: 'rejected' }
        }
        // 旧的没撤掉：两张都只减仓，多平不了；再撤一次，还不行就说出来
        const first = await cancelAlgo(old)
        const gone = first.kind === 'ok' ? first : await cancelAlgo(old)
        if (gone.kind !== 'ok' && !(gone.kind === 'rejected' && MISSING.has(gone.code))) {
          loosen(order.clientId, old)
          options.reread()
          return { kind: 'ok', data: {}, note: `新的挂上了，旧的那张没撤掉（${gone.message}），请到币安撤` }
        }
        return { kind: 'ok', data: {} }
      }
      const sentAt = now()
      const gone = await cancelAlgo(old)
      if (gone.kind !== 'ok') {
        // 新的还没挂：这张委托还是旧的那张
        turn.undo()
        const row =
          gone.kind === 'rejected'
            ? null
            : await landed(sentAt, async () => {
                const got = await algoBy(old)
                return got.kind === 'ok' && got.data?.algoStatus === 'NEW' ? { kind: 'ok', data: null } : got
              })
        options.reread()
        if (gone.kind === 'rejected') return gone
        if (row === 'unknown') return UNKNOWN
        if (row?.algoStatus === 'CANCELED') return lostWith(swap, gone.message)
        return rejected(`没有回话，查过了，没有改成（${gone.message}）`)
      }
      if (swap.halted) {
        turn.undo()
        return lostWith(swap, HALTED)
      }
      const made = await put()
      if (made === 'unknown') {
        options.reread()
        return UNKNOWN
      }
      if (made.kind === 'failed') {
        turn.undo()
        return lostWith(swap, made.message)
      }
      // 挂新的那一下来不及拦：挂上了就撤掉
      if (swap.halted) {
        const dropped = await cancelAlgo(turn.clientId)
        if (dropped.kind === 'ok') return lostWith(swap, HALTED)
        options.reread()
        return { kind: 'ok', data: {}, note: `新的那张要撤，没撤掉（${dropped.message}），请到币安看` }
      }
      return { kind: 'ok', data: {} }
    } finally {
      turn.done()
    }
  }

  const clearing = new Set<string>()
  async function cancelSurplus(order: SurplusOrder) {
    const { product, symbol, clientId, algo, orderId } = order
    const id = `${product}:${symbol}:${orderId ?? clientId}`
    if (clearing.has(id)) return
    clearing.add(id)
    try {
      for (let tries = 1; tries <= SURPLUS_TRIES; tries += 1) {
        const outcome = algo
          ? await cancelAlgo(clientId)
          : await (product === 'spot' ? spot : perp).trade(
              'DELETE',
              product === 'spot' ? '/api/v3/order' : '/fapi/v1/order',
              { symbol, ...(orderId ? { orderId } : { origClientOrderId: clientId }) },
            )
        if (outcome.kind === 'ok') return options.reread()
        if (outcome.kind === 'rejected' && MISSING.has(outcome.code)) return
        options.log(`surplus ${id}: ${outcome.message}`)
        await sleep(ASK_MS)
      }
    } finally {
      clearing.delete(id)
    }
  }

  return {
    place,
    amend,
    cancel,
    find,
    cancelSurplus,
    halt() {
      for (const swap of swaps.values()) swap.halted = true
      return swaps.size > 0
    },
    async settled() {
      await Promise.all([...swaps.values()].map((swap) => swap.done))
    },
  }
}

const averageText = (quote: string, filled: string) =>
  Number(filled) > 0 ? String(Number((Number(quote) / Number(filled)).toPrecision(12))) : '0'
