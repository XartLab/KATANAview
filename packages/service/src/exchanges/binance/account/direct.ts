// SPDX-License-Identifier: AGPL-3.0-only
// 急停、平仓直接问币安：怎么读、怎么撤、怎么发平仓单；撤哪些留哪些由 direct-engine.ts 判断。
import { canon, dec } from '@katanaview/ledger'
import type { DirectPart, DirectPosition, ExchangeDirect, TradeOutcome } from '../../direct.ts'
import { createDirect, type Hanging } from '../../direct-engine.ts'
import { asExchangeError } from '../../exchange-error.ts'
import type { Text } from '@katanaview/market/wire/message'
import type { OrderRules } from '../../async-venue.ts'
import { parseRef, type BinanceProduct } from '../symbols.ts'
import type { ClientIds } from './client-ids.ts'
import { WEIGHT } from './endpoints.ts'
import {
  instIdOf,
  isConditional,
  orderIdOf,
  rawIdOf,
  refFrom,
  sideOf,
  type AlgoRaw,
  type PerpOrderRaw,
  type PerpPositionRaw,
  type SpotAccountRaw,
  type SpotOrderRaw,
  type SymbolConfigRaw,
} from './mapping.ts'
import type { PrivateRest } from './rest.ts'
import type { BinanceTrade } from './trade.ts'

/** 急停一共最多等正在换的单这么久（同 direct-engine.ts 等撤单回话的 CANCEL_MS）；没等到的，新的挂上以后也会马上撤。 */
const SWAP_MS = 5_000

const legOf = (positionSide: string) =>
  positionSide === 'LONG' ? ('long' as const) : positionSide === 'SHORT' ? ('short' as const) : ('net' as const)
const priceOf = (...values: (string | undefined)[]) => values.find((value) => Number(value) > 0) ?? null

/**
 * 一个账户急停、平仓时最多要读掉的权重：挂单和仓位先读一遍、再核对三轮（direct-engine.ts 的 ROUNDS），共四遍。
 * 限频器把它留给前台，正在补历史时按下去也马上读得到。
 */
export const CLEAR_WEIGHT: Record<BinanceProduct, number> = {
  spot: WEIGHT.spotAccount + 4 * WEIGHT.spotOpenOrders,
  perp: 4 * (2 * WEIGHT.perpOpenOrders + WEIGHT.perpPositions + WEIGHT.perpSymbolConfig),
}

export function createBinanceDirect(options: {
  uid: string
  exchange: Text
  spot: PrivateRest
  perp: PrivateRest
  hasPerp: () => boolean
  trade: BinanceTrade
  ids: ClientIds
  rules: (instrument: string) => Promise<(OrderRules & { base: string }) | null>
  log: (message: string) => void
}): ExchangeDirect {
  const { spot, perp, ids, trade } = options
  const symbolOf = (instId: string) => instId.replace(/-PERP$/, '')
  const productOf = (instId: string): BinanceProduct => (instId.endsWith('-PERP') ? 'perp' : 'spot')

  const row = (
    product: BinanceProduct,
    part: DirectPart,
    raw: { symbol: string; side: string; id: string | number; clientId: string },
  ) => {
    const instId = instIdOf(product, raw.symbol)
    const id = orderIdOf(product, raw.symbol, raw.id)
    return {
      id,
      key: `${part}:${id}`,
      part,
      instId,
      instrument: refFrom(product, raw.symbol) ?? instId,
      spot: product === 'spot',
      side: sideOf(raw.side),
      clientId: ids.baseOf(ids.raw(id, raw.clientId)),
    }
  }

  async function orders(part: DirectPart): Promise<Hanging[]> {
    if (part === 'spot_orders') {
      const rows = await spot.call<SpotOrderRaw[]>('GET', '/api/v3/openOrders', {}, WEIGHT.spotOpenOrders)
      return rows.map((raw) => {
        const stop = isConditional(raw.type)
        return {
          ...row('spot', part, { ...raw, id: raw.orderId, clientId: raw.clientOrderId }),
          type: stop ? 'stop' : 'limit',
          algo: false,
          qty: canon(dec(raw.origQty)),
          filledQty: canon(dec(raw.executedQty)),
          price: priceOf(stop ? raw.stopPrice : undefined, raw.price),
          leg: 'net',
          stop,
          reduceOnly: false,
          ...(raw.orderListId !== undefined && raw.orderListId >= 0 ? { ocoId: `spot-${raw.orderListId}` } : {}),
        }
      })
    }
    if (!options.hasPerp()) return []
    if (part === 'perp_orders') {
      const rows = await perp.call<PerpOrderRaw[]>('GET', '/fapi/v1/openOrders', {}, WEIGHT.perpOpenOrders)
      return rows.map((raw) => {
        const stop = isConditional(raw.origType ?? raw.type)
        return {
          ...row('perp', part, { ...raw, id: raw.orderId, clientId: raw.clientOrderId }),
          type: stop ? 'stop' : raw.type === 'MARKET' ? 'market' : 'limit',
          algo: false,
          qty: canon(dec(raw.origQty)),
          filledQty: canon(dec(raw.executedQty)),
          price: priceOf(raw.price, raw.stopPrice),
          leg: legOf(raw.positionSide),
          stop,
          reduceOnly: raw.reduceOnly === true || raw.closePosition === true,
        }
      })
    }
    const rows = await perp.call<AlgoRaw[]>('GET', '/fapi/v1/openAlgoOrders', {}, WEIGHT.perpOpenOrders)
    return rows.map((raw) => ({
      ...row('perp', part, { ...raw, id: `a${raw.algoId}`, clientId: raw.clientAlgoId }),
      type: 'stop',
      algo: true,
      qty: canon(dec(raw.quantity || '0')),
      filledQty: '0',
      price: priceOf(raw.triggerPrice, raw.price),
      leg: legOf(raw.positionSide),
      stop: true,
      reduceOnly: raw.reduceOnly === true || raw.closePosition === true,
    }))
  }

  const cancel = (order: Hanging): Promise<TradeOutcome<unknown>> => {
    const id = rawIdOf(order.id)
    if (order.part === 'spot_orders')
      return spot.trade('DELETE', '/api/v3/order', { symbol: symbolOf(order.instId), orderId: id })
    return order.part === 'perp_algos'
      ? perp.trade('DELETE', '/fapi/v1/algoOrder', { algoId: id.slice(1) })
      : perp.trade('DELETE', '/fapi/v1/order', { symbol: symbolOf(order.instId), orderId: id })
  }

  const statusOf = async (instId: string, id: string): Promise<string | null> => {
    const params = { symbol: symbolOf(instId), orderId: rawIdOf(id) }
    const outcome =
      productOf(instId) === 'spot'
        ? await spot.trade<{ status: string }>('GET', '/api/v3/order', params, WEIGHT.spotOrder)
        : await perp.trade<{ status: string }>('GET', '/fapi/v1/order', params)
    return outcome.kind === 'ok' ? outcome.data.status : null
  }

  const engine = createDirect({
    exchange: options.exchange,
    parts: ['spot_orders', 'perp_orders', 'perp_algos'],
    orders,
    cancel,
    log: options.log,
    async mine() {
      const account = await spot.call<SpotAccountRaw>(
        'GET',
        '/api/v3/account',
        { omitZeroBalances: true },
        WEIGHT.spotAccount,
      )
      return String(account.uid) === options.uid
    },
    async positions(): Promise<DirectPosition[]> {
      if (!options.hasPerp()) return []
      const [rows, configs] = await Promise.all([
        perp.call<PerpPositionRaw[]>('GET', '/fapi/v3/positionRisk', {}, WEIGHT.perpPositions),
        perp.call<SymbolConfigRaw[]>('GET', '/fapi/v1/symbolConfig', {}, WEIGHT.perpSymbolConfig),
      ])
      const isolated = new Set(configs.filter((item) => item.marginType === 'ISOLATED').map((item) => item.symbol))
      return rows
        .filter((raw) => Number(raw.positionAmt) !== 0)
        .map((raw) => {
          const instId = instIdOf('perp', raw.symbol)
          const size = canon(dec(raw.positionAmt))
          return {
            instId,
            instrument: refFrom('perp', raw.symbol) ?? instId,
            leg: legOf(raw.positionSide),
            size,
            qty: size,
            avgPrice: priceOf(raw.entryPrice),
            marginMode: isolated.has(raw.symbol) ? 'isolated' : 'cross',
          }
        })
    },
    async canceled(order) {
      if (order.part === 'perp_algos') {
        const outcome = await perp.trade<AlgoRaw>('GET', '/fapi/v1/algoOrder', { algoId: rawIdOf(order.id).slice(1) })
        return outcome.kind === 'ok' && outcome.data.algoStatus === 'CANCELED'
      }
      return (await statusOf(order.instId, order.id)) === 'CANCELED'
    },
    async cancelKnown({ instrument, clientId, exchangeId }) {
      const key = { instrument, clientId, exchangeId }
      const plain = await trade.cancel({ ...key, stop: false })
      // 只凭台账撤：没有普通委托号的可能是还没触发的条件单，那边再撤一次
      return plain.kind === 'rejected' && !exchangeId && parseRef(instrument)?.product === 'perp'
        ? trade.cancel({ ...key, stop: true })
        : plain
    },
    async close(position, qty) {
      const outcome = await perp.trade<{ orderId: number }>('POST', '/fapi/v1/order', {
        symbol: symbolOf(position.instId),
        side: dec(position.size).gt(0) ? 'SELL' : 'BUY',
        type: 'MARKET',
        quantity: qty,
        // 双向持仓只带 positionSide，不能带 reduceOnly
        ...(position.leg === 'net' ? { reduceOnly: true } : { positionSide: position.leg.toUpperCase() }),
        // 认得出是我们下的（mapping.ts 的 isOurs），台账不会当成别处下的单
        newClientOrderId: `kclose${crypto.randomUUID().replaceAll('-', '').slice(0, 24)}`,
        newOrderRespType: 'ACK',
      })
      return outcome.kind === 'ok'
        ? { kind: 'ok', data: { ordId: orderIdOf('perp', symbolOf(position.instId), outcome.data.orderId) } }
        : outcome
    },
    async step(instrument) {
      const rules = await options.rules(instrument)
      return rules?.marketStep ?? rules?.qtyStep ?? null
    },
    async ended(instId, orderId) {
      const status = await statusOf(instId, orderId)
      return status !== null && status !== 'NEW' && status !== 'PARTIALLY_FILLED'
    },
    async spot(instrument) {
      const rules = await options.rules(instrument)
      if (!rules) throw new Error(`no such instrument ${instrument}`)
      const account = await spot.call<SpotAccountRaw>(
        'GET',
        '/api/v3/account',
        { omitZeroBalances: true },
        WEIGHT.spotAccount,
      )
      const held = account.balances.find((item) => item.asset === rules.base)
      const free = dec(held?.free ?? '0')
      return { ccy: rules.base, available: canon(free), total: canon(free.plus(held?.locked ?? '0')) }
    },
    backoff: (outcome) => (outcome.kind === 'rejected' && outcome.code === '-1003' ? 2_000 : null),
    final: (error) => asExchangeError(error).final,
  })
  return {
    ...engine,
    /** 正在换的会开仓的条件单，旧的已撤、新的还没挂上的那一下读挂单看不见它：先叫停，等它办完再读一遍。 */
    clear(inFlight) {
      let left = SWAP_MS
      trade.halt()
      return engine.clear(async () => {
        const swapping = trade.halt() && left > 0
        if (swapping) {
          const from = performance.now()
          await Promise.race([trade.settled(), new Promise((resolve) => setTimeout(resolve, left))])
          left -= performance.now() - from
        }
        return (await inFlight()) || swapping
      })
    },
  }
}
