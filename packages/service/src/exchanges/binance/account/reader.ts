// SPDX-License-Identifier: AGPL-3.0-only
// 读币安账户：余额、持仓、委托、成交。现货和 U 本位合约是两个钱包、两套接口，合成一个账户。
//
// 币安的历史委托和成交只能一个品种一个品种地问，所以先得知道问哪些：
//   合约：手续费流水（income，近 3 个月）里出现过的、有仓位的、推送里见过的、台账里下过单的；
//   现货：没有这样的流水，问手上有余额的币和常见计价币配成的、推送里见过的、台账里下过单的。
//   断开期间在别处买进又全部卖掉、台账里从来没有过的现货品种，币安没有办法查出来，这种补不到。
import { BINANCE_RULES } from '../rules.ts'
import type { AccountConfig, AccountFill, AccountOrder, AccountState } from '@katanaview/market/wire/account'
import { isLiveOrder } from '@katanaview/market/wire/account'
import type { ReportedAlgo, ReportedCashflow } from '@katanaview/execution'
import type { AccountRead, ExchangeEnv, FillsRead, KnownInstruments } from '../../account-manager.ts'
import type { OpenInLedger } from '../../account-sink.ts'
import { ExchangeError } from '../../exchange-error.ts'
import { runInBackground } from '../../../priority.ts'
import { parseRef, type BinanceProduct } from '../symbols.ts'
import type { ClientIds } from './client-ids.ts'
import {
  balancesOf,
  binanceTransferTypes,
  fillOf,
  isConditional,
  isOurs,
  orderIdOf,
  orderOf,
  perpOrder,
  positionsOf,
  rawIdOf,
  refFrom,
  reportedBinanceDeposit,
  reportedBinanceTransfer,
  reportedBinanceWithdraw,
  reportedFundingIncome,
  spotOrder,
  type AlgoRaw,
  type DepositHistoryRaw,
  type FundingIncomeRaw,
  type PerpAccountRaw,
  type PerpOrderRaw,
  type PerpPositionRaw,
  type PerpTradeRaw,
  type SpotAccountRaw,
  type SpotOrderRaw,
  type SpotTradeRaw,
  type SymbolConfigRaw,
  type UniversalTransferRaw,
  type WithdrawHistoryRaw,
} from './mapping.ts'
import { TIMEOUT_MS, type PrivateRest } from './rest.ts'
import type { SurplusOrder } from './trade.ts'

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

/** 下单从发出去到在币安查得到，最多隔这么久：请求的超时加上币安还会收它的时限。比这新的单查不到不算没了。 */
const NEW_MS = TIMEOUT_MS + BINANCE_RULES.live.landsMs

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
  /** 换单以后多出来的一张，要撤掉。 */
  onExtra: (order: SurplusOrder) => void
  log?: (message: string) => void
}) {
  const { env, spot, perp, ids, now, log } = options
  /** 这把密钥没有合约权限、或没开合约账户时只看现货。 */
  let hasPerp = true

  async function config(): Promise<AccountConfig> {
    const account = await spot.call<SpotAccountRaw>('GET', '/api/v3/account', { omitZeroBalances: true })
    if (typeof account.uid !== 'number') throw new ExchangeError('other', 'no_uid', 'account.uid')
    let dual = false
    let canTrade = account.canTrade === true
    try {
      const found = await perp.call<{ dualSidePosition: boolean; canTrade: boolean }>(
        'GET',
        '/fapi/v1/accountConfig',
        {},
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
      spot.call<SpotAccountRaw>('GET', '/api/v3/account', { omitZeroBalances: true }),
      spot.call<{ symbol: string; price: string }[]>('GET', '/api/v3/ticker/price', {}),
      hasPerp ? perp.call<PerpAccountRaw>('GET', '/fapi/v3/account', {}) : null,
      hasPerp ? perp.call<PerpPositionRaw[]>('GET', '/fapi/v3/positionRisk', {}) : [],
      hasPerp ? perp.call<SymbolConfigRaw[]>('GET', '/fapi/v1/symbolConfig', {}) : [],
    ])
    return {
      ...balancesOf(wallet, margin, new Map(prices.map((item) => [item.symbol, Number(item.price)])), now()),
      positions: margin ? positionsOf(rows, margin, configs) : [],
    }
  }

  // ---- 委托 ----

  const algoHistory = (symbol: string) => perp.call<AlgoRaw[]>('GET', '/fapi/v1/allAlgoOrders', { symbol, limit: 500 })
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
  /** 下架了的代码（-1121）没有历史可读：别让它把整个账户的一轮拖垮。 */
  async function listed<T>(run: Promise<T[]>): Promise<T[]> {
    try {
      return await run
    } catch (error) {
      if (error instanceof ExchangeError && error.code === '-1121') return []
      throw error
    }
  }
  /** 历史读起来重，排在下单、撤单和急停要读的后面。 */
  const history = (name: Named) => runInBackground(() => listed(pastOf(name)))
  async function pastOf({ product, symbol }: Named): Promise<Row[]> {
    if (product === 'spot')
      return (await spot.call<SpotOrderRaw[]>('GET', '/api/v3/allOrders', { symbol, limit: 500 })).map(fromSpot)
    if (!hasPerp) return []
    learn(await algoHistory(symbol))
    return (await perp.call<PerpOrderRaw[]>('GET', '/fapi/v1/allOrders', { symbol, limit: 500 })).map(fromPerp)
  }

  /** 问一张单；没有这张是 null。 */
  async function ask<T>(run: Promise<T>): Promise<T | null> {
    try {
      return await run
    } catch (error) {
      if (error instanceof ExchangeError && (error.code === '-2013' || error.code === '-1121')) return null
      throw error
    }
  }
  /**
   * 台账里还挂着、挂单和历史里都没有的一张，按单号问。币安的历史只留几天：合约的历史委托一次只给近 7 天，
   * 撤掉、作废又一笔没成交的 3 天后就查不到了（All Orders 的说明）。所以查不到的是撤掉了，已经成交的部分照台账。
   */
  async function askOne({ clientId, order }: OpenInLedger): Promise<{ rows: Row[]; algos: ReportedAlgo[] }> {
    const { product, symbol } = parseRef(order.instrument)!
    let id = order.exchangeOrderId && !order.exchangeOrderId.includes(':') ? order.exchangeOrderId : null
    if (product === 'perp' && !id && clientId && (order.type === 'stop' || order.type === 'stop_limit')) {
      const current = ids.current(clientId)
      const algo = await ask(perp.call<AlgoRaw>('GET', '/fapi/v1/algoOrder', { clientAlgoId: current }))
      if (!algo)
        // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 委托备注是存档文字，不随界面语言变
        return { rows: [], algos: [{ clientId, state: 'canceled', at: now(), note: '币安里已经没有这张单' }] }
      learn([algo])
      if (!(Number(algo.actualOrderId) > 0)) return { rows: [], algos: ended(algo) }
      id = orderIdOf('perp', symbol, String(algo.actualOrderId))
    }
    const params = id ? { symbol, orderId: rawIdOf(id) } : { symbol, origClientOrderId: ids.current(clientId) }
    const row =
      product === 'spot'
        ? await ask(spot.call<SpotOrderRaw>('GET', '/api/v3/order', params)).then((raw) => raw && fromSpot(raw))
        : await ask(perp.call<PerpOrderRaw>('GET', '/fapi/v1/order', params)).then((raw) => raw && fromPerp(raw))
    if (row) return { rows: [row], algos: [] }
    if (!id) return { rows: [], algos: [] }
    const gone = orderOf({
      product,
      symbol,
      id: rawIdOf(id),
      clientId,
      side: order.side.toUpperCase(),
      type: order.type === 'market' ? 'MARKET' : 'LIMIT',
      tif: order.tif ?? 'GTC',
      status: 'CANCELED',
      price: order.price ?? '0',
      qty: order.qty,
      filled: order.filledQty,
      avgPrice: order.avgPrice === null ? null : Number(order.avgPrice),
      createdAt: order.createdAt,
      updatedAt: now(),
    })
    return { rows: [{ clientId, order: gone }], algos: [] }
  }

  async function orders(known: KnownInstruments): Promise<Required<Pick<AccountRead, 'orders' | 'algos'>>> {
    const startedAt = now()
    const [spotOpen, perpOpen, algoOpen] = await Promise.all([
      spot.call<SpotOrderRaw[]>('GET', '/api/v3/openOrders', {}),
      hasPerp ? perp.call<PerpOrderRaw[]>('GET', '/fapi/v1/openOrders', {}) : [],
      hasPerp ? perp.call<AlgoRaw[]>('GET', '/fapi/v1/openAlgoOrders', {}) : [],
    ])
    learn(algoOpen)
    const live = known.live.map(parseRef).filter((item) => item !== null)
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
    const algos = hasPerp ? (await Promise.all([...symbols].map((symbol) => listed(algoHistory(symbol))))).flat() : []
    learn(algos)
    const past = (await Promise.all(live.map(history))).flat()
    const open = [...spotOpen.map(fromSpot), ...perpOpen.map(fromPerp)]
    ids.sync(
      [...open, ...past, ...[...algoOpen, ...algos].map((row) => ({ clientId: row.clientAlgoId }))].map(
        (row) => row.clientId,
      ),
    )
    // 换单以后多出来的：新的有了、旧的还挂着；旧的先成交了、新的还挂着
    const filled = [...open, ...past].filter((row) => row.order.filled > 0)
    const extra = (clientId: string) =>
      ids.leftover(clientId) || filled.some((row) => ids.surplus(row.clientId, row.order.filled) === clientId)
    for (const raw of spotOpen)
      if (extra(raw.clientOrderId))
        options.onExtra({ product: 'spot', symbol: raw.symbol, clientId: raw.clientOrderId, algo: false })
    for (const raw of algoOpen)
      if (extra(raw.clientAlgoId))
        options.onExtra({ product: 'perp', symbol: raw.symbol, clientId: raw.clientAlgoId, algo: true })
    for (const { clientId, order } of perpOpen.map(fromPerp))
      if (extra(clientId))
        options.onExtra({
          product: 'perp',
          symbol: order.instId.replace(/-PERP$/, ''),
          clientId,
          algo: false,
          orderId: rawIdOf(order.id),
        })

    const seenIds = new Set([...open, ...past].map((row) => row.order.id))
    const seenClients = new Set([
      ...[...open, ...past].map((row) => ids.baseOf(row.clientId)),
      ...[...algoOpen, ...algos].map((row) => ids.baseOf(row.clientAlgoId)),
    ])
    const missing = known.open.filter(({ clientId, order }) => {
      const name = parseRef(order.instrument)
      if (!name || (name.product === 'perp' && !hasPerp)) return false
      if (order.createdAt > startedAt - NEW_MS || ids.busy(clientId)) return false
      return !seenClients.has(clientId) && !(order.exchangeOrderId && seenIds.has(order.exchangeOrderId))
    })
    const asked = await Promise.all(missing.map(askOne))
    past.push(...asked.flatMap((item) => item.rows))

    const byId = new Map(recent(actual(past)).map((order) => [order.id, order]))
    // 挂着的先读、历史后读：中间结束了的以历史为准
    for (const order of actual(open)) if (!byId.has(order.id)) byId.set(order.id, order)
    return { orders: [...byId.values()], algos: [...algos.flatMap(ended), ...asked.flatMap((item) => item.algos)] }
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
    if (hasPerp) {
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
    return [...refs].map(parseRef).filter((item) => item !== null && (hasPerp || item.product === 'spot')) as Named[]
  }

  /** 读取一段时间内的币安合约资金费流水（GET /fapi/v1/income?incomeType=FUNDING_FEE），按 tranId 去重。 */
  async function funding(from: number, until = now()): Promise<ReportedCashflow[]> {
    if (!hasPerp) return []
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
      const from = Math.max(readAt - HISTORY_MS, since ?? readAt - FIRST_MS)
      return funding(from, readAt)
    })

  /**
   * 读取一段时间内的币安实盘转入转出流水（仅 live 环境，demo 无 /sapi 钱包接口）：
   * 汇总现货充值（deposit/hisrec）、现货提现（withdraw/history）与跨交易边界的万向划转（asset/transfer），
   * 按各自流水编号去重并按时间升序返回。
   */
  async function transfers(from: number, until = now()): Promise<ReportedCashflow[]> {
    if (env !== 'live') return []
    const found = new Map<string, ReportedCashflow>()
    const types = binanceTransferTypes(hasPerp)
    let start = Math.max(0, from)
    while (start <= until) {
      const end = Math.min(start + HISTORY_MS, until)
      // 1. 现货充值（单页最多 1000 条，用 offset 翻页）
      for (let offset = 0; ; ) {
        const rows = await spot.call<DepositHistoryRaw[]>('GET', '/sapi/v1/capital/deposit/hisrec', {
          startTime: start,
          endTime: end,
          offset,
          limit: PAGE,
        })
        for (const row of rows) {
          const mapped = reportedBinanceDeposit(row)
          if (mapped) found.set(mapped.dedupeKey, mapped)
        }
        if (rows.length < PAGE) break
        offset += rows.length
      }
      // 2. 现货提现（单页最多 1000 条，用 offset 翻页）
      for (let offset = 0; ; ) {
        const rows = await spot.call<WithdrawHistoryRaw[]>('GET', '/sapi/v1/capital/withdraw/history', {
          startTime: start,
          endTime: end,
          offset,
          limit: PAGE,
        })
        for (const row of rows) {
          const mapped = reportedBinanceWithdraw(row)
          if (mapped) found.set(mapped.dedupeKey, mapped)
        }
        if (rows.length < PAGE) break
        offset += rows.length
      }
      // 3. 跨交易边界万向划转（每页最多 100 条，用 current 翻页）
      for (const { type, kind } of types) {
        for (let current = 1; ; current += 1) {
          const page = await spot.call<{ total?: number; rows?: UniversalTransferRaw[] }>(
            'GET',
            '/sapi/v1/asset/transfer',
            { type, startTime: start, endTime: end, current, size: 100 },
          )
          const rows = page.rows ?? []
          for (const row of rows) {
            const mapped = reportedBinanceTransfer(row, kind)
            if (mapped) found.set(mapped.dedupeKey, mapped)
          }
          if (rows.length < 100) break
        }
      }
      start = end + 1
    }
    return [...found.values()].sort((a, b) => a.time - b.time)
  }

  const transferHistory = (since: number | null) =>
    runInBackground(() => {
      const readAt = now()
      const from = Math.max(readAt - HISTORY_MS, since ?? readAt - FIRST_MS)
      return transfers(from, readAt)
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

  return {
    config,
    funds,
    fills,
    funding,
    fundingHistory,
    transfers,
    transferHistory,
    hasPerp: () => hasPerp,
    algoHistory,
    learn,
    ended,
    async read(known: KnownInstruments): Promise<AccountRead> {
      const [money, listed] = await Promise.all([funds(), orders(known)])
      return { ...money, ...listed }
    },
  }
}
