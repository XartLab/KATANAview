// SPDX-License-Identifier: AGPL-3.0-only
// 币安账户的余额/持仓、历史成交与合约资金费读取。
import { isLiveOrder, type AccountFill, type AccountOrder, type AccountState } from '@katanaview/market/wire/account'
import type { ReportedCashflow } from '@katanaview/execution'
import type { AccountRead, FillsRead, KnownInstruments } from '../../account-manager.ts'
import { runInBackground } from '../../../priority.ts'
import { parseRef, type BinanceProduct } from '../symbols.ts'
import {
  balancesOf,
  fillOf,
  orderIdOf,
  positionsOf,
  refFrom,
  reportedFundingIncome,
  type FundingIncomeRaw,
  type PerpAccountRaw,
  type PerpPositionRaw,
  type PerpTradeRaw,
  type SpotAccountRaw,
  type SpotTradeRaw,
  type SymbolConfigRaw,
} from './mapping.ts'
import type { PrivateRest } from './rest.ts'

const DAY = 86_400_000
/** 合约成交一次最多问 7 天，手续费流水只有近 3 个月；现货成交一次最多问 24 小时（各接口文档）。 */
const PERP_WINDOW_MS = 7 * DAY
const SPOT_WINDOW_MS = DAY
const HISTORY_MS = 89 * DAY
/** 第一次连上成交往回读这么久（合约成交一次能问到的最长一段）。 */
const FIRST_MS = PERP_WINDOW_MS
const CASHFLOW_FIRST_MS = HISTORY_MS
const PAGE = 1000
/** 现货配对用的计价币：币安成交额最大的几种，加上手上有余额的。 */
const QUOTES = ['USDT', 'USDC', 'FDUSD', 'BTC', 'ETH', 'BNB']

type Income = { symbol: string; time: number }
export type BinanceNamed = { product: BinanceProduct; symbol: string }
type Named = BinanceNamed

export function createFillsReader(options: {
  spot: PrivateRest
  perp: PrivateRest
  hasPerp: () => boolean
  spotSymbols: () => Promise<ReadonlySet<string>>
  now: () => number
  listed: <T>(run: Promise<T[]>) => Promise<T[]>
  history: (name: BinanceNamed) => Promise<readonly { order: AccountOrder }[]>
  log?: (message: string) => void
}) {
  const { spot, perp, now, listed, history, log } = options

  // ---- 余额、持仓 ----

  async function funds(): Promise<Pick<AccountRead, 'equityUsd' | 'balances' | 'positions'>> {
    const [wallet, prices, margin, rows, configs] = await Promise.all([
      spot.call<SpotAccountRaw>('GET', '/api/v3/account', { omitZeroBalances: true }),
      spot.call<{ symbol: string; price: string }[]>('GET', '/api/v3/ticker/price', {}),
      options.hasPerp() ? perp.call<PerpAccountRaw>('GET', '/fapi/v3/account', {}) : null,
      options.hasPerp() ? perp.call<PerpPositionRaw[]>('GET', '/fapi/v3/positionRisk', {}) : [],
      options.hasPerp() ? perp.call<SymbolConfigRaw[]>('GET', '/fapi/v1/symbolConfig', {}) : [],
    ])
    return {
      ...balancesOf(wallet, margin, new Map(prices.map((item) => [item.symbol, Number(item.price)])), now()),
      positions: margin ? positionsOf(rows, margin, configs) : [],
    }
  }

  // ---- 成交 ----

  /** 一段时间里的全部成交：一窗一窗问，一窗装不下的按成交号往后翻。 */
  async function trades<T extends { id: number; time: number }>(
    load: (params: Record<string, number>) => Promise<T[]>,
    from: number,
    until: number,
    window: number,
  ): Promise<T[]> {
    const found = new Map<number, T>()
    let start = from
    while (start <= until) {
      const end = Math.min(start + window - 1, until)
      let batch = await load({ startTime: start, endTime: end, limit: PAGE })
      for (const row of batch) found.set(row.id, row)
      let last = end
      while (batch.length === PAGE) {
        const tail = batch.reduce((most, row) => (row.id > most.id ? row : most))
        last = Math.max(last, tail.time)
        if (tail.time > until) break
        batch = await load({ fromId: tail.id + 1, limit: PAGE })
        for (const row of batch) found.set(row.id, row)
      }
      start = last + 1
    }
    return [...found.values()].filter((row) => row.time >= from)
  }
  type Trade = { product: BinanceProduct; raw: SpotTradeRaw | PerpTradeRaw; side: string; maker: boolean }
  async function perpTrades(symbol: string, from: number, until: number): Promise<Trade[]> {
    const rows = await trades<PerpTradeRaw>(
      (params) => perp.call('GET', '/fapi/v1/userTrades', { symbol, ...params }),
      from,
      until,
      PERP_WINDOW_MS,
    )
    return rows.map((raw) => ({ product: 'perp', raw, side: raw.side, maker: raw.maker }))
  }
  async function spotTrades(symbol: string, from: number, until: number): Promise<Trade[]> {
    const load = (params: Record<string, number>) =>
      spot.call<SpotTradeRaw[]>('GET', '/api/v3/myTrades', { symbol, ...params })
    // 不带时间是最近的 1000 笔：多半一次就够，不用一天一天地问
    const latest = await load({ limit: PAGE })
    const whole = latest.length < PAGE || latest.some((row) => row.time < from)
    const rows = whole ? latest.filter((row) => row.time >= from) : await trades(load, from, until, SPOT_WINDOW_MS)
    return rows.map((raw) => ({
      product: 'spot',
      raw,
      side: raw.isBuyer ? 'BUY' : 'SELL',
      maker: raw.isMaker,
    }))
  }

  async function candidates(from: number, state: AccountState, heard: readonly string[], known: KnownInstruments) {
    const refs = new Set<string>([
      ...known.all,
      ...heard.map((key) => key.slice(0, key.lastIndexOf(':'))),
      ...state.orders.flatMap((order) => order.ref ?? []),
      ...state.positions.flatMap((position) => position.ref ?? []),
    ])
    if (options.hasPerp()) {
      let start = from
      for (;;) {
        const rows = await perp.call<Income[]>('GET', '/fapi/v1/income', {
          incomeType: 'COMMISSION',
          startTime: start,
          endTime: now(),
          limit: PAGE,
        })
        for (const row of rows) {
          const ref = refFrom('perp', row.symbol)
          if (ref) refs.add(ref)
        }
        const last = rows.reduce((most, row) => Math.max(most, row.time), 0)
        if (rows.length < PAGE || last <= start) break
        start = last
      }
    }
    const listed = await options.spotSymbols()
    const held = state.balances.filter((item) => item.equity !== 0).map((item) => item.ccy)
    for (const base of held)
      for (const quote of new Set([...QUOTES, ...held])) {
        const ref = listed.has(base + quote) ? refFrom('spot', base + quote) : null
        if (ref) refs.add(ref)
      }
    const hasPerp = options.hasPerp()
    return [...refs].map(parseRef).filter((item) => item !== null && (hasPerp || item.product === 'spot')) as Named[]
  }

  /** 读取一段时间内的币安合约资金费流水（GET /fapi/v1/income?incomeType=FUNDING_FEE），按 tranId 去重。 */
  async function funding(from: number, until = now()): Promise<ReportedCashflow[]> {
    if (!options.hasPerp()) return []
    const found = new Map<string, ReportedCashflow>()
    let start = Math.max(0, from)
    for (;;) {
      const rows = await perp.call<FundingIncomeRaw[]>('GET', '/fapi/v1/income', {
        incomeType: 'FUNDING_FEE',
        startTime: start,
        endTime: until,
        limit: PAGE,
      })
      for (const row of rows) {
        const mapped = reportedFundingIncome(row)
        if (mapped) found.set(mapped.dedupeKey, mapped)
        else if (row.incomeType === 'FUNDING_FEE' && Number(row.income) !== 0)
          log?.(`跳过无法映射的币安资金费流水（tranId=${String(row.tranId)}，symbol=${row.symbol}）`)
      }
      const last = rows.reduce((most, row) => Math.max(most, row.time), 0)
      if (rows.length < PAGE || last <= start) break
      start = last
    }
    return [...found.values()].sort((a, b) => a.time - b.time)
  }

  const fundingHistory = (since: number | null) =>
    runInBackground(() => {
      const readAt = now()
      const from = Math.max(readAt - HISTORY_MS, since ?? readAt - CASHFLOW_FIRST_MS)
      return funding(from, readAt)
    })

  const fills = (input: Parameters<typeof readFills>[0]) => runInBackground(() => readFills(input))
  async function readFills(input: {
    since: number | null
    state: AccountState
    heard: readonly string[]
    known: KnownInstruments
  }): Promise<FillsRead> {
    const readAt = now()
    const edge = readAt - HISTORY_MS
    const from = Math.max(edge, input.since ?? readAt - FIRST_MS)
    const names = await candidates(from, input.state, input.heard, input.known)
    const found = await Promise.all(
      names.map(async (name) => {
        const load = name.product === 'spot' ? spotTrades : perpTrades
        const [rows, past] = await Promise.all([listed(load(name.symbol, from, readAt)), history(name)])
        return { rows, past: past.map(({ order }) => order) }
      }),
    )
    const feeUnknown = new Set<string>()
    const orderOfId = new Map(found.flatMap(({ past }) => past.map((order) => [order.id, order] as const)))
    let unreadable = 0
    let contractUnreadable = false
    const list: AccountFill[] = []
    for (const { product, raw, side, maker } of found.flatMap(({ rows }) => rows)) {
      const order = orderOfId.get(orderIdOf(product, raw.symbol, raw.orderId))
      const fill = fillOf({
        product,
        symbol: raw.symbol,
        id: raw.id,
        orderId: raw.orderId,
        clientId: order?.clientId ?? '',
        side,
        price: raw.price,
        qty: raw.qty,
        commission: raw.commission,
        commissionAsset: raw.commissionAsset,
        maker,
        external: order?.external ?? true,
        time: raw.time,
      })
      if (!(fill.price > 0) || !(fill.size > 0) || !(fill.time > 0)) {
        unreadable += 1
        contractUnreadable ||= product === 'perp'
        continue
      }
      if (raw.commission === undefined || !raw.commissionAsset) feeUnknown.add(fill.id)
      list.push(fill)
    }
    list.sort((a, b) => a.time - b.time)
    return {
      fills: list,
      feeUnknown,
      unreadable,
      contractUnreadable,
      readAt,
      stop: 'end',
      from,
      edge,
      endpoint: 'GET /fapi/v1/userTrades, /api/v3/myTrades',
      orders: [...orderOfId.values()].filter(
        (order) => !isLiveOrder(order) && order.filled > 0 && order.createdAt >= from,
      ),
    }
  }

  return { funds, fills, funding, fundingHistory }
}
