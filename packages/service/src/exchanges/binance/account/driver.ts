// SPDX-License-Identifier: AGPL-3.0-only
// 把币安的读、推、下单、急停拼成账户会话要的 AccountDriver（account-manager.ts）。
import type { RetryClock } from '../../retry-clock.ts'
import type { Agent } from 'node:http'
import type { AccountEvent, AccountState } from '@katanaview/market/wire/account'
import { isLiveOrder } from '@katanaview/market/wire/account'
import type { Text } from '@katanaview/market/wire/message'
import type { AccountDriver, AccountRecord } from '../../account-manager.ts'
import { createLimiter, type Limiter } from '../../limiter.ts'
import { WEIGHT_HEADROOM } from '../endpoints.ts'
import { BINANCE_RULES } from '../rules.ts'
import { parseRef, type BinanceProduct } from '../symbols.ts'
import type { BinanceTuning } from '../market.ts'
import { createClientIds } from './client-ids.ts'
import { createBinanceDirect } from './direct.ts'
import type { AccountEndpoints } from './endpoints.ts'
import { createReader } from './reader.ts'
import { createPrivateRest } from './rest.ts'
import type { RulesBook } from './rules.ts'
import { createBinanceStream, type BinancePush } from './stream.ts'
import { createBinanceTrade, type BinanceTrade, type SurplusOrder } from './trade.ts'

export type BinanceDriver = AccountDriver<BinancePush, BinanceTrade>

export function createBinanceDriver(options: {
  record: AccountRecord
  exchange: Text
  endpoints: AccountEndpoints
  limiters: Record<BinanceProduct, Limiter>
  sapiIp?: Limiter
  rules: RulesBook
  fetch?: typeof fetch
  agent?: Agent
  tuning?: BinanceTuning
  retryClock?: RetryClock
  now?: () => number
  onRateMismatch?: (route: string) => void
  log: (message: string) => void
}): BinanceDriver {
  const { record, endpoints, limiters, rules, log } = options
  const now = options.now ?? Date.now
  const credentials = { apiKey: record.secrets.apiKey ?? '', apiSecret: record.secrets.apiSecret ?? '' }
  const sapiLimiters = options.sapiIp
    ? {
        ip: options.sapiIp,
        uid: createLimiter({
          capacity: Math.floor(BINANCE_RULES[record.env].pools.sapiUid!.limit * WEIGHT_HEADROOM),
          windowMs: 60_000,
        }),
      }
    : undefined
  const rest = (product: BinanceProduct) =>
    createPrivateRest({
      base: endpoints[product],
      credentials,
      limiter: limiters[product],
      ...(product === 'spot' && sapiLimiters ? { sapiLimiters } : {}),
      env: record.env,
      fetch: options.fetch,
      now,
      onRateMismatch: options.onRateMismatch,
    })
  const spot = rest('spot')
  const perp = rest('perp')
  const ids = createClientIds()
  function onExtra(order: SurplusOrder) {
    log(`surplus ${order.symbol} ${order.clientId}`)
    void trade.cancelSurplus(order)
  }
  const reader = createReader({
    env: record.env,
    spot,
    perp,
    ids,
    now,
    log,
    onExtra: (order) => onExtra(order),
    spotSymbols: async () =>
      new Set(
        [...(await rules.all()).keys()].map(parseRef).flatMap((item) => (item?.product === 'spot' ? item.symbol : [])),
      ),
  })
  const trade = createBinanceTrade({ spot, perp, ids, reread: () => stream.reread(), log, clock: options.retryClock })
  const stream = createBinanceStream({
    env: record.env,
    endpoints,
    credentials,
    perp,
    reader,
    ids,
    onSurplus: (order, clientId) => {
      const product = order.instId.endsWith('-PERP') ? 'perp' : 'spot'
      onExtra({ product, symbol: order.instId.replace(/-PERP$/, ''), clientId, algo: product === 'perp' })
    },
    agent: options.agent,
    tuning: options.tuning,
    now,
    log,
  })

  return {
    config: reader.config,
    read: (_config, known) => reader.read(known),
    fills: reader.fills,
    funding: reader.fundingHistory,
    ...(record.env === 'live' ? { transfers: reader.transferHistory } : {}),
    stream,
    trade,
    direct: (uid) =>
      createBinanceDirect({
        uid,
        exchange: options.exchange,
        spot,
        perp,
        hasPerp: reader.hasPerp,
        trade,
        ids,
        rules: async (instrument) => (await rules.all()).get(instrument) ?? null,
        log,
      }),
    apply,
  }
}

/** 一条推送换成事件；比手上的旧的不要。 */
export function apply(state: AccountState, push: BinancePush): AccountEvent[] {
  if (push.kind === 'funds') {
    const { equityUsd, balances, positions } = push
    // 事件是合并进去的：没有了的要写成零才会去掉
    const now = <T, K extends keyof T>(before: readonly T[], after: readonly T[], key: K) => {
      const listed = new Set(after.map((item) => item[key]))
      return before.filter((item) => !listed.has(item[key]))
    }
    return [
      {
        type: 'balances',
        equityUsd,
        balances: [
          ...balances,
          ...now(state.balances, balances, 'ccy').map((item) => ({
            ...item,
            equity: 0,
            cash: 0,
            available: 0,
            frozen: 0,
          })),
        ],
      },
      {
        type: 'positions',
        positions: [...positions, ...now(state.positions, positions, 'id').map((item) => ({ ...item, qty: 0 }))],
      },
    ]
  }
  const events: AccountEvent[] = []
  const { order, fill } = push
  if (order) {
    const held = state.orders.find((item) => item.id === order.id)
    const older =
      held !== undefined &&
      (held.updatedAt > order.updatedAt || held.filled > order.filled || (!isLiveOrder(held) && isLiveOrder(order)))
    // 合约的推送里没有下单时刻，用第一次见到的
    if (!older) events.push({ type: 'orders', orders: [held ? { ...order, createdAt: held.createdAt } : order] })
  }
  if (fill && !state.fills.some((item) => item.id === fill.id)) events.push({ type: 'fills', fills: [fill] })
  return events
}
