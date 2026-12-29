// SPDX-License-Identifier: AGPL-3.0-only
// 币安的下单口子（TradePort）：现货与 U 本位合约的下单、改单、撤单、按号查。只有场所（经网关）和急停直连调它。
// 合约的条件单（止损、止损限价）走 algoOrder 那一套，触发以后才变成普通委托；现货的条件单就是普通委托的一种。
// 改单：合约的限价单原地改。别的币安都不能原地改价，换一张新的：
//   现货用 cancelReplace（撤成了才下新的）；
//   合约只减仓的条件单先挂新的再撤旧的，保护不断；会开仓的先撤旧的，不能两张同时在。
import type { TradeOutcome } from '../../direct.ts'
import type { AmendOutcome, FoundOrder, OrderKey, PlaceOrder, TradePort } from '../../async-venue.ts'
import { parseRef } from '../symbols.ts'
import type { ClientIds } from './client-ids.ts'
import { WEIGHT } from './endpoints.ts'
import { orderIdOf, rawIdOf, stateOf, type AlgoRaw, type PerpOrderRaw, type SpotOrderRaw } from './mapping.ts'
import type { Params, PrivateRest } from './rest.ts'

/* oxlint-disable katana-i18n/no-cjk-literal -- 这里的中文写进委托备注，是存档文字，不随界面语言变 */

/** 币安说没有这张单：查单 -2013，撤单 -2011。 */
const MISSING = new Set(['-2013', '-2011'])
const STATE = { live: 'working', partially_filled: 'partial', filled: 'filled', canceled: 'canceled' } as const
const stateIn = (status: string): FoundOrder['state'] =>
  status === 'REJECTED' ? 'rejected' : STATE[stateOf(status) as keyof typeof STATE]

const rejected = (message: string) => ({ kind: 'rejected' as const, code: 'katana', message })

export type BinanceTrade = TradePort & {
  /** 撤掉多出来的那张（旧单在被换掉以前先成交了）。 */
  cancelSurplus(product: 'spot' | 'perp', symbol: string, clientId: string, stop: boolean): Promise<void>
}

export function createBinanceTrade(options: {
  spot: PrivateRest
  perp: PrivateRest
  ids: ClientIds
  /** 不知道换成了没有：重新读一遍账户。 */
  reread: () => void
}): BinanceTrade {
  const { spot, perp, ids } = options

  const target = (instrument: string) => parseRef(instrument)
  const plainId = (
    key: OrderKey,
    name: 'origClientOrderId' | 'cancelOrigClientOrderId' = 'origClientOrderId',
  ): Params => (key.exchangeId ? { orderId: rawIdOf(key.exchangeId) } : { [name]: ids.current(key.clientId) })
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
      const outcome = await placeAlgo(symbol, order, order.clientId)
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
    if (isAlgo(key)) {
      const outcome = await cancelAlgo(ids.current(key.clientId))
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

  async function algoOf(key: OrderKey): Promise<TradeOutcome<AlgoRaw | null>> {
    const outcome = await perp.trade<AlgoRaw>('GET', '/fapi/v1/algoOrder', {
      clientAlgoId: ids.current(key.clientId),
    })
    return outcome.kind === 'rejected' && MISSING.has(outcome.code) ? { kind: 'ok', data: null } : outcome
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
          data: { exchangeId: null, state, filledQty: '0', avgPrice: null, updatedAt: algo.updateTime },
        }
      }
      params = { orderId: String(algo.actualOrderId) }
    }
    const outcome =
      product === 'spot'
        ? await spot.trade<SpotOrderRaw>('GET', '/api/v3/order', { symbol, ...params }, WEIGHT.spotOrder)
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
      },
    }
  }

  async function amend(
    order: PlaceOrder & { filledQty: string },
    next: { qty: string; price: string | null; stopPrice: string | null },
  ): Promise<AmendOutcome> {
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
    let standing: Partial<PlaceOrder> = {}
    if (product === 'perp') {
      // 在哪条腿上、是不是只减仓以币安现在挂着的那张为准：台账的委托里不记腿
      const now = await algoOf(order)
      if (now.kind !== 'ok') return now
      if (now.data?.algoStatus !== 'NEW') {
        options.reread()
        return rejected('这张条件单已经不在了（触发了或撤了），改不了')
      }
      const { positionSide, reduceOnly } = now.data
      standing = {
        posSide: positionSide === 'LONG' ? 'long' : positionSide === 'SHORT' ? 'short' : null,
        reduceOnly: reduceOnly === true,
      }
    }
    const old = ids.current(order.clientId)
    const turn = ids.next(order.clientId)
    const revised = { ...order, ...standing, ...next }
    /** 平仓方向的：多挂一张也平不过头。 */
    const closes = revised.posSide
      ? (revised.posSide === 'long') === (order.side === 'sell')
      : revised.reduceOnly === true
    const uncertain = () => {
      turn.done()
      options.reread()
    }
    const failed = (outcome: Exclude<TradeOutcome<unknown>, { kind: 'ok' }>): AmendOutcome => {
      // 拒了的旧单还在，退回它的号；没回话的留着新号，重新读一遍账户就知道现在挂的是哪张
      if (outcome.kind === 'rejected') turn.undo()
      uncertain()
      return outcome
    }

    if (product === 'spot') {
      const outcome = await spot.trade<{ newOrderResponse?: { orderId?: number } }>(
        'POST',
        '/api/v3/order/cancelReplace',
        {
          ...spotBody(symbol, revised),
          cancelReplaceMode: 'STOP_ON_FAILURE',
          cancelOrigClientOrderId: old,
          newClientOrderId: turn.clientId,
        },
      )
      if (outcome.kind === 'ok') {
        turn.done()
        const id = outcome.data.newOrderResponse?.orderId
        return { kind: 'ok', data: id ? { exchangeId: orderIdOf(product, symbol, id) } : {} }
      }
      // -2021：旧的撤了、新的没下成；-2022：两样都没成
      if (outcome.kind === 'rejected' && outcome.code === '-2021') {
        uncertain()
        return { kind: 'lost', message: outcome.message }
      }
      return failed(outcome)
    }

    const put = () => placeAlgo(symbol, revised, turn.clientId)
    if (closes) {
      const outcome = await put()
      if (outcome.kind !== 'ok') return failed(outcome)
      const gone = await cancelAlgo(old)
      // 旧的没撤掉：两张都只减仓，多平不了；再撤一次，还不行就说出来
      const still = gone.kind === 'ok' ? gone : await cancelAlgo(old)
      if (still.kind !== 'ok' && !(still.kind === 'rejected' && MISSING.has(still.code))) {
        uncertain()
        return { kind: 'ok', data: {}, note: `新的挂上了，旧的那张没撤掉（${still.message}），请到币安撤` }
      }
      turn.done()
      return { kind: 'ok', data: {} }
    }
    const gone = await cancelAlgo(old)
    if (gone.kind !== 'ok') return failed(gone)
    const outcome = await put()
    turn.done()
    if (outcome.kind === 'ok') return { kind: 'ok', data: {} }
    options.reread()
    return outcome.kind === 'rejected' ? { kind: 'lost', message: outcome.message } : outcome
  }

  return {
    place,
    amend,
    cancel,
    find,
    async cancelSurplus(product, symbol, clientId, stop) {
      if (product === 'perp' && stop) await cancelAlgo(clientId)
      else
        await (product === 'spot' ? spot : perp).trade(
          'DELETE',
          product === 'spot' ? '/api/v3/order' : '/fapi/v1/order',
          { symbol, origClientOrderId: clientId },
        )
      options.reread()
    },
  }
}

const averageText = (quote: string, filled: string) =>
  Number(filled) > 0 ? String(Number((Number(quote) / Number(filled)).toPrecision(12))) : '0'
