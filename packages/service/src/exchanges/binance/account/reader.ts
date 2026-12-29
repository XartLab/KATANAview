// SPDX-License-Identifier: AGPL-3.0-only
// 读币安账户：余额、持仓、委托、成交。现货和 U 本位合约是两个钱包、两套接口，合成一个账户。
//
// 币安的历史委托和成交只能一个品种一个品种地问，所以先得知道问哪些：
//   合约：手续费流水（income，近 3 个月）里出现过的、有仓位的、推送里见过的、台账里下过单的；
//   现货：没有这样的流水，问手上有余额的币和常见计价币配成的、推送里见过的、台账里下过单的。
//   断开期间在别处买进又全部卖掉、台账里从来没有过的现货品种，币安没有办法查出来，这种补不到。
import type { AccountConfig, AccountFill, AccountOrder, AccountState } from '@katanaview/market/wire/account'
import { isLiveOrder } from '@katanaview/market/wire/account'
import type { ReportedAlgo } from '@katanaview/execution'
import type { AccountRead, ExchangeEnv, FillsRead, KnownInstruments } from '../../account-manager.ts'
import { ExchangeError } from '../../exchange-error.ts'
import { parseRef, type BinanceProduct } from '../symbols.ts'
import type { ClientIds } from './client-ids.ts'
import { WEIGHT } from './endpoints.ts'
import {
  balancesOf,
  fillOf,
  isConditional,
  isOurs,
  orderIdOf,
  perpOrder,
  positionsOf,
  refFrom,
  spotOrder,
  type AlgoRaw,
  type PerpAccountRaw,
  type PerpOrderRaw,
  type PerpPositionRaw,
  type PerpTradeRaw,
  type SpotAccountRaw,
  type SpotOrderRaw,
  type SpotTradeRaw,
  type SymbolConfigRaw,
} from './mapping.ts'
import type { PrivateRest } from './rest.ts'

const DAY = 86_400_000
/** 合约成交一次最多问 7 天，手续费流水只有近 3 个月；现货成交一次最多问 24 小时（各接口文档）。 */
const PERP_WINDOW_MS = 7 * DAY
const SPOT_WINDOW_MS = DAY
const HISTORY_MS = 89 * DAY
/** 第一次连上，往回读这么久（合约成交一次能问到的最长一段）。 */
const FIRST_MS = PERP_WINDOW_MS
const PAGE = 1000
/** 一个品种的历史委托：别处下的只留最近这么多（同 OKX 的历史委托一页），我们下的全留。 */
const OTHERS_KEEP = 100
/** 现货配对用的计价币：币安成交额最大的几种，加上手上有余额的。 */
const QUOTES = ['USDT', 'USDC', 'FDUSD', 'BTC', 'ETH', 'BNB']

type Income = { symbol: string; time: number }
type Named = { product: BinanceProduct; symbol: string }

export type AccountReader = ReturnType<typeof createReader>

export function createReader(options: {
  env: ExchangeEnv
  spot: PrivateRest
  perp: PrivateRest
  ids: ClientIds
  /** 交易所有没有这个现货代码（目录没读到时抛）。 */
  spotSymbols: () => Promise<ReadonlySet<string>>
  now: () => number
}) {
  const { env, spot, perp, ids, now } = options
  /** 这把密钥没有合约权限、或没开合约账户时只看现货。 */
  let hasPerp = true

  async function config(): Promise<AccountConfig> {
    const account = await spot.call<SpotAccountRaw>(
      'GET',
      '/api/v3/account',
      { omitZeroBalances: true },
      WEIGHT.spotAccount,
    )
    if (typeof account.uid !== 'number') throw new ExchangeError('other', 'no_uid', 'account.uid')
    let dual = false
    let canTrade = account.canTrade === true
    try {
      const found = await perp.call<{ dualSidePosition: boolean; canTrade: boolean }>(
        'GET',
        '/fapi/v1/accountConfig',
        {},
        WEIGHT.perpAccountConfig,
      )
      hasPerp = true
      dual = found.dualSidePosition === true
      canTrade ||= found.canTrade
    } catch (error) {
      // 现货那边已经认了这把密钥，合约说不行就是没有合约权限
      if (!(error instanceof ExchangeError) || error.code !== '-2015') throw error
      hasPerp = false
    }
    let withdraw = false
    if (env === 'live') {
      // 模拟交易没有这个接口。canTrade 说的是账户，密钥自己的权限只有这里有
      const key = await spot.call<{
        enableWithdrawals?: boolean
        enableSpotAndMarginTrading?: boolean
        enableFutures?: boolean
      }>('GET', '/sapi/v1/account/apiRestrictions')
      withdraw = key.enableWithdrawals === true
      canTrade &&= key.enableSpotAndMarginTrading === true || key.enableFutures === true
    }
    return {
      uid: String(account.uid),
      level: '',
      levelName: hasPerp
        ? /*i18n*/ { id: 'service.binance.account.both', message: '现货和 U 本位合约' }
        : /*i18n*/ { id: 'service.binance.account.spotOnly', message: '只有现货' },
      positionMode: dual ? 'long_short_mode' : 'net_mode',
      positionModeName: dual
        ? /*i18n*/ { id: 'service.binance.account.hedge', message: '双向持仓' }
        : /*i18n*/ { id: 'service.binance.account.oneWay', message: '单向持仓' },
      permissions: ['read_only', ...(canTrade ? ['trade'] : []), ...(withdraw ? ['withdraw'] : [])],
      demo: env === 'demo',
    }
  }

  // ---- 余额、持仓 ----

  async function funds(): Promise<Pick<AccountRead, 'equityUsd' | 'balances' | 'positions'>> {
    const [wallet, prices, margin, rows, configs] = await Promise.all([
      spot.call<SpotAccountRaw>('GET', '/api/v3/account', { omitZeroBalances: true }, WEIGHT.spotAccount),
      spot.call<{ symbol: string; price: string }[]>('GET', '/api/v3/ticker/price', {}, WEIGHT.spotPrices),
      hasPerp ? perp.call<PerpAccountRaw>('GET', '/fapi/v3/account', {}, WEIGHT.perpAccount) : null,
      hasPerp ? perp.call<PerpPositionRaw[]>('GET', '/fapi/v3/positionRisk', {}, WEIGHT.perpPositions) : [],
      hasPerp ? perp.call<SymbolConfigRaw[]>('GET', '/fapi/v1/symbolConfig', {}, WEIGHT.perpSymbolConfig) : [],
    ])
    return {
      ...balancesOf(wallet, margin, new Map(prices.map((item) => [item.symbol, Number(item.price)])), now()),
      positions: margin ? positionsOf(rows, margin, configs) : [],
    }
  }

  // ---- 委托 ----

  const algoHistory = (symbol: string) =>
    perp.call<AlgoRaw[]>('GET', '/fapi/v1/allAlgoOrders', { symbol, limit: 500 }, WEIGHT.perpAllOrders)
  /** 记下条件单触发出来的是哪张。 */
  function learn(rows: readonly AlgoRaw[]) {
    for (const row of rows)
      if (Number(row.actualOrderId) > 0)
        ids.link(orderIdOf('perp', row.symbol, String(row.actualOrderId)), row.clientAlgoId)
  }
  const fromPerp = (raw: PerpOrderRaw) => {
    const clientId = ids.raw(orderIdOf('perp', raw.symbol, raw.orderId), raw.clientOrderId)
    return { clientId, order: perpOrder(raw, ids.baseOf(clientId)) }
  }
  const fromSpot = (raw: SpotOrderRaw) => ({
    clientId: raw.clientOrderId,
    order: spotOrder(raw, ids.baseOf(raw.clientOrderId)),
  })
  /** 被换掉的旧单不算：它对着的那张委托还在。 */
  type Row = { clientId: string; order: AccountOrder }
  const actual = (rows: readonly Row[]) =>
    rows.filter(({ clientId, order }) => !ids.replaced(clientId, order.filled)).map(({ order }) => order)
  const recent = (orders: readonly AccountOrder[]) => {
    const others = orders.filter((order) => order.external).sort((a, b) => b.updatedAt - a.updatedAt)
    const kept = new Set(others.slice(0, OTHERS_KEEP))
    return orders.filter((order) => !order.external || kept.has(order))
  }
  async function history({ product, symbol }: Named): Promise<Row[]> {
    if (product === 'spot')
      return (
        await spot.call<SpotOrderRaw[]>('GET', '/api/v3/allOrders', { symbol, limit: 500 }, WEIGHT.spotAllOrders)
      ).map(fromSpot)
    if (!hasPerp) return []
    learn(await algoHistory(symbol))
    return (
      await perp.call<PerpOrderRaw[]>('GET', '/fapi/v1/allOrders', { symbol, limit: 500 }, WEIGHT.perpAllOrders)
    ).map(fromPerp)
  }

  async function orders(known: readonly string[]): Promise<Required<Pick<AccountRead, 'orders' | 'algos'>>> {
    const [spotOpen, perpOpen, algoOpen] = await Promise.all([
      spot.call<SpotOrderRaw[]>('GET', '/api/v3/openOrders', {}, WEIGHT.spotOpenOrders),
      hasPerp ? perp.call<PerpOrderRaw[]>('GET', '/fapi/v1/openOrders', {}, WEIGHT.perpOpenOrders) : [],
      hasPerp ? perp.call<AlgoRaw[]>('GET', '/fapi/v1/openAlgoOrders', {}, WEIGHT.perpOpenOrders) : [],
    ])
    learn(algoOpen)
    const live = known.map(parseRef).filter((item) => item !== null)
    // 条件单触发出来、还没成交完的：要问清楚是哪张条件单
    const strays = new Set(
      perpOpen
        .filter(
          (raw) =>
            isConditional(raw.origType) &&
            !isOurs(ids.baseOf(raw.clientOrderId)) &&
            !ids.linked(orderIdOf('perp', raw.symbol, raw.orderId)),
        )
        .map((raw) => raw.symbol),
    )
    const symbols = new Set([...strays, ...live.filter((item) => item.product === 'perp').map((item) => item.symbol)])
    const algos = hasPerp ? (await Promise.all([...symbols].map(algoHistory))).flat() : []
    learn(algos)
    const past = (await Promise.all(live.map(history))).flat()
    const open = [...spotOpen.map(fromSpot), ...perpOpen.map(fromPerp)]
    ids.sync(
      [...open, ...past, ...[...algoOpen, ...algos].map((row) => ({ clientId: row.clientAlgoId }))].map(
        (row) => row.clientId,
      ),
    )
    const byId = new Map(recent(actual(past)).map((order) => [order.id, order]))
    // 挂着的先读、历史后读：中间结束了的以历史为准
    for (const order of actual(open)) if (!byId.has(order.id)) byId.set(order.id, order)
    return { orders: [...byId.values()], algos: algos.flatMap(ended) }
  }

  /** 一张条件单自己结束了（撤了、没下成）；触发了的由下出来的那张说。 */
  function ended(row: AlgoRaw): ReportedAlgo[] {
    if (!['CANCELED', 'EXPIRED', 'REJECTED'].includes(row.algoStatus) || ids.replaced(row.clientAlgoId, 0)) return []
    return [
      {
        clientId: ids.baseOf(row.clientAlgoId),
        state: row.algoStatus === 'CANCELED' ? 'canceled' : 'rejected',
        at: row.updateTime,
        // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 委托备注是存档文字，不随界面语言变
        note: row.algoStatus === 'CANCELED' ? '交易所侧已撤销' : `币安条件单没有下成（${row.algoStatus}）`,
      },
    ]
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
      (params) => perp.call('GET', '/fapi/v1/userTrades', { symbol, ...params }, WEIGHT.perpTrades),
      from,
      until,
      PERP_WINDOW_MS,
    )
    return rows.map((raw) => ({ product: 'perp', raw, side: raw.side, maker: raw.maker }))
  }
  async function spotTrades(symbol: string, from: number, until: number): Promise<Trade[]> {
    const load = (params: Record<string, number>) =>
      spot.call<SpotTradeRaw[]>('GET', '/api/v3/myTrades', { symbol, ...params }, WEIGHT.spotTrades)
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
    if (hasPerp) {
      let start = from
      for (;;) {
        const rows = await perp.call<Income[]>(
          'GET',
          '/fapi/v1/income',
          { incomeType: 'COMMISSION', startTime: start, endTime: now(), limit: PAGE },
          WEIGHT.perpIncome,
        )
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
    return [...refs].map(parseRef).filter((item) => item !== null && (hasPerp || item.product === 'spot')) as Named[]
  }

  async function fills(input: {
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
        const [rows, past] = await Promise.all([load(name.symbol, from, readAt), history(name)])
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

  return {
    config,
    funds,
    fills,
    hasPerp: () => hasPerp,
    algoHistory,
    learn,
    ended,
    async read(known: KnownInstruments): Promise<AccountRead> {
      const [money, listed] = await Promise.all([funds(), orders(known.live)])
      return { ...money, ...listed }
    },
  }
}
