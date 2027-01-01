// SPDX-License-Identifier: AGPL-3.0-only
// 不走网络的假 OKX（同一个进程里、推送是同步的）：真的账户管理器 + 真的交易模块 + SQLite 文件。
// 测「回报排队时又来了急停、平仓、关服务」这种要卡准先后的事用；签名、断线重连这些用 fake-okx.ts。
import type { Account, Order, ReconcileRun, Trade } from '@katanaview/ledger'
import type { InstrumentInput } from '@katanaview/ledger'
import type { Venue } from '@katanaview/execution/venues'
import type { LedgerWatchItem } from '@katanaview/market/wire/trading'
import { vaultNameOf } from '../exchanges/okx/account/credentials.ts'
import { createOkxAccountManager } from '../exchanges/okx/account/manager.ts'

import type { OkxFillRaw, OkxOrderRaw, OkxPrivatePush } from '../exchanges/okx/account/types.ts'
import type { OkxMeta } from '../exchanges/okx/mapping.ts'
import type { OkxTradeRest } from '../exchanges/okx/trade/rest.ts'
import { createScope } from '../sources.ts'
import type { EngineHost } from '@katanaview/market/wire/engine'
import { createTrading } from '../trading/ops.ts'
import { FAKE_CREDENTIALS } from './fake-okx-account.ts'
import { createManualClock, createRetryClock, type ManualClock } from './manual-clock.ts'
import { createMemoryVault } from './memory-vault.ts'

export const INLINE_REF = 'BTCUSDT-PERP.OKX'
export const INLINE_T0 = Date.UTC(2026, 11, 26, 2)
const INST = 'BTC-USDT-SWAP'
/** 第二个品种，只用来挂单。 */
export const INLINE_OTHER = 'ETH-USDT-SWAP'
const OTHER_REF = 'ETHUSDT-PERP.OKX'
/** 现货：成交只动 ETH 余额，不动上面那个永续的仓位。 */
export const INLINE_SPOT = 'ETH-USDT'
export const INLINE_SPOT_REF = 'ETHUSDT.OKX'
const SPEC: InstrumentInput = {
  ref: INLINE_REF,
  kind: 'linear',
  base: 'BTC',
  quote: 'USDT',
  tickSize: '0.1',
  contractSize: '1',
  qtyStep: '0',
}
const SPOT_SPEC: InstrumentInput = { ...SPEC, ref: INLINE_SPOT_REF, kind: 'spot', base: 'ETH' }
const META: OkxMeta = {
  instId: INST,
  ref: INLINE_REF,
  product: 'perp',
  base: 'BTC',
  quote: 'USDT',
  ctVal: 1,
  inverse: false,
}

/** 交易所一侧：挂单、成交、持仓都在内存里，服务关了重开它还在。clientOrderIdOf 是 execution 包的那个（dev 里不直接引它）。 */
export function createInlineOkx(clientOrderIdOf: (orderId: string) => string, { hedge = false } = {}) {
  const orders = new Map<string, OkxOrderRaw>()
  const fills: OkxFillRaw[] = []
  /** 永续的仓位：全仓、逐仓各一份。 */
  const books = { cross: 0, isolated: 0 }
  /** 双向持仓：全仓、逐仓里多空各一份，都是正数。 */
  const legs: Record<string, number> = {}
  type Mode = keyof typeof books
  const isSpot = (instId: string) => instId.split('-').length === 2
  const modeOf = (order: { tdMode?: string }): Mode => (order.tdMode === 'isolated' ? 'isolated' : 'cross')
  const net = () => books.cross + books.isolated
  /** 接下来几次读仓位：[过多少毫秒才看仓位，看完再过多少毫秒才回话]。 */
  const positionDelays: [number, number][] = []
  /** 正常下单那条路的撤单，过这么多毫秒才撤掉。 */
  let cancelDelay = 0
  /** 平这一种仓位的单都拒。 */
  const refuse = new Set<Mode>()
  /** 这几张单怎么撤都撤不掉。 */
  const stuck = new Set<string>()
  /** 撤单到的时候已经抢先成交的。 */
  const fillsFirst = new Set<string>()
  let flatAt = 0
  let ids = 0
  /** 每动一次往后走一毫秒，时间不重复。 */
  let time = INLINE_T0
  /** 开着的那个服务的钟，跟交易所的一起拨。 */
  let clockNow: ManualClock | null = null
  let price = 100
  let listener: ((push: OkxPrivatePush) => void) | null = null
  /** 现货的币：一共多少、其中被占着多少。 */
  const coins = { total: 0, frozen: 0 }
  /** 挂着的卖单占着的币；止损没触发前不占。 */
  const offered = () =>
    [...orders.values()]
      .filter((order) => live(order) && isSpot(order.instId) && order.side === 'sell' && order.ordType !== 'stop')
      .reduce((sum, order) => sum + Number(order.sz) - Number(order.accFillSz), 0)
  const details = () =>
    coins.total === 0
      ? []
      : [
          {
            ccy: 'ETH',
            eq: String(coins.total),
            cashBal: String(coins.total),
            availBal: String(coins.total - coins.frozen - offered()),
            availEq: '',
            frozenBal: String(coins.frozen + offered()),
            ordFrozen: String(coins.frozen),
            eqUsd: '0',
            upl: '',
            uTime: String(time),
          },
        ]
  /** 读不出来的几类计划单（ordType）。 */
  const algosDown = new Set<string>()
  /** 接下来几次读品种目录失败。 */
  let directoryDown = 0
  let directoryReads = 0
  /** REST 还查不到的成交号（推送比成交接口快）。 */
  const hiddenFills = new Set<string>()
  /** 按先后记：请引擎停下、发撤单请求。 */
  const events: string[] = []
  /** 读成交：先不回话的、接下来几次失败的。 */
  let fillsHeld: Promise<void> | null = null
  let fillsDown = 0
  /** 对账先读账户配置：先不回话，就一直是「正在重连」。 */
  let configHeld: Promise<void> | null = null
  let readsDown = false
  const readable = () => {
    if (readsDown) throw new Error('503')
  }
  const hold = (set: (held: Promise<void> | null) => void) => {
    let release = () => {}
    set(new Promise<void>((resolve) => (release = resolve)))
    return () => {
      set(null)
      release()
    }
  }
  const bookRow = (mode: Mode) => ({
    posId: mode,
    instId: INST,
    instType: 'SWAP',
    posSide: 'net',
    pos: String(books[mode]),
    avgPx: '100',
    markPx: '100',
    upl: '0',
    liqPx: '',
    lever: '1',
    mgnMode: mode,
    uTime: String(time),
  })
  const legKey = (order: { tdMode?: string; posSide?: string }) => `${modeOf(order)}|${order.posSide}`
  const legRow = (key: string) => {
    const [mode, posSide] = key.split('|') as [Mode, string]
    return { ...bookRow(mode), posId: key, posSide, pos: String(legs[key]) }
  }
  const push = (order: OkxOrderRaw) => listener?.({ kind: 'orders', data: [{ ...order }] })
  const live = (order: OkxOrderRaw) => order.state === 'live' || order.state === 'partially_filled'
  const place = (side: 'buy' | 'sell', input: Partial<OkxOrderRaw> = {}) => {
    const at = String((time += 1))
    const order = {
      ordId: `E${(ids += 1)}`,
      clOrdId: '',
      instId: INST,
      side,
      ordType: 'limit',
      state: 'live',
      px: '90',
      sz: '1',
      accFillSz: '0',
      avgPx: '',
      tag: '',
      cTime: at,
      uTime: at,
      ...input,
    }
    orders.set(order.ordId, order)
    push(order)
    return order.ordId
  }
  const okx = {
    place,
    events,
    hiddenFills,
    /** 成交 size 张，每笔价格轮着变。 */
    fill(ordId: string, size = 1) {
      const order = orders.get(ordId)!
      const at = String((time += 1))
      price = 100 + ((price - 99) % 7)
      const done = Number(order.accFillSz) + size
      const avg = (Number(order.avgPx || 0) * Number(order.accFillSz) + price * size) / done
      Object.assign(order, {
        accFillSz: String(done),
        avgPx: String(avg),
        state: done >= Number(order.sz) ? 'filled' : 'partially_filled',
        uTime: at,
      })
      const signed = order.side === 'buy' ? size : -size
      if (isSpot(order.instId)) coins.total += signed
      else if (hedge) legs[legKey(order)] = (legs[legKey(order)] ?? 0) + (order.posSide === 'long' ? signed : -signed)
      else books[modeOf(order)] += signed
      if (net() === 0) flatAt = time
      const fill = { tradeId: `T${fills.length + 1}`, fillPx: String(price), fillSz: String(size), execType: 'T' }
      fills.push({
        ...fill,
        instId: order.instId,
        ordId,
        clOrdId: order.clOrdId,
        billId: String(fills.length + 1),
        tag: order.tag,
        side: order.side,
        feeCcy: 'USDT',
        fee: '-0.05',
        ts: at,
      })
      push({ ...order, ...fill, fillTime: at, fillFee: '-0.05', fillFeeCcy: 'USDT' })
      if (isSpot(order.instId)) okx.balance(1000)
      if (order.instId === INST)
        listener?.({ kind: 'positions', data: [hedge ? legRow(legKey(order)) : bookRow(modeOf(order))] })
    },
    cancel(ordId: string) {
      const order = orders.get(ordId)
      if (!order || !live(order) || stuck.has(ordId)) return
      Object.assign(order, { state: 'canceled', uTime: String((time += 1)) })
      push(order)
      // 撤掉卖单，占着的币解冻，余额跟着推
      if (isSpot(order.instId)) okx.balance(1000)
    },
    trade(side: 'buy' | 'sell', size = 1) {
      okx.fill(place(side, { sz: String(size) }), size)
    },
    balance(total: number) {
      listener?.({
        kind: 'balance',
        data: [{ totalEq: String(total), uTime: String((time += 1)), details: details() }],
      })
    },
    coins,
    algosDown,
    /** 买卖现货。 */
    tradeSpot(side: 'buy' | 'sell', size: number) {
      okx.fill(place(side, { instId: INLINE_SPOT, sz: String(size) }), size)
    },
    resting: () => [...orders.values()].filter(live),
    /** 还挂着、会开仓加仓的单。 */
    opening: () => [...orders.values()].filter((order) => live(order) && !order.reduceOnly),
    position: net,
    books,
    legs,
    stuck,
    fillsFirst,
    positionDelays,
    slowCancel: (ms: number) => void (cancelDelay = ms),
    refuse,
    /** 仓位最近一次正好归零的时刻：在它以前挂的止损，服务会自己收掉。 */
    flatAt: () => flatAt,
    /** 交易所的钟往前拨。 */
    pass(ms: number) {
      time += ms
      clockNow?.set(time)
    },
    fills: () => fills.length,
    /** 成交接口给的原样（改它来装坏数据）。 */
    rawFills: () => fills,
    holdFills: () => hold((held) => (fillsHeld = held)),
    failFills(times: number) {
      fillsDown = times
    },
    /** 读挂单、读仓位都失败。 */
    failReads(on: boolean) {
      readsDown = on
    },
    holdReconnect: () => hold((held) => (configHeld = held)),
    failDirectory(times: number) {
      directoryDown = times
    },
    directoryReads: () => directoryReads,
  }
  const rest = {
    config: async () => {
      await configHeld
      return [{ uid: '1', acctLv: '2', posMode: hedge ? 'long_short_mode' : 'net_mode', perm: 'read_only,trade' }]
    },
    balance: async () => [{ totalEq: '1000', uTime: String(time), details: details() }],
    positions: async () => {
      const [before = 0, after = 0] = positionDelays.shift() ?? []
      if (before > 0) await new Promise((resolve) => setTimeout(resolve, before))
      readable()
      const rows = hedge
        ? Object.keys(legs)
            .filter((key) => legs[key] !== 0)
            .map(legRow)
        : (['cross', 'isolated'] as const).filter((mode) => books[mode] !== 0).map(bookRow)
      if (after > 0) await new Promise((resolve) => setTimeout(resolve, after))
      return rows
    },
    pendingOrders: async () => {
      readable()
      return okx
        .resting()
        .filter((order) => order.ordType !== 'stop')
        .map((order) => ({ ...order }))
    },
    pendingAlgos: async (type: string) => {
      if (algosDown.has(type)) throw new Error('503')
      if (type !== 'trigger') return []
      return okx
        .resting()
        .filter((order) => order.ordType === 'stop')
        .map((order) => ({ ...order, algoId: order.ordId, algoClOrdId: order.clOrdId, ordType: 'trigger' }))
    },
    recentOrders: async (type: 'SPOT' | 'SWAP', after?: string) => {
      const all = [...orders.values()]
      const from = after === undefined ? all.length : all.findIndex((order) => order.ordId === after)
      return all
        .slice(0, from)
        .filter((order) => !live(order) && isSpot(order.instId) === (type === 'SPOT'))
        .slice(-100)
        .reverse()
        .map((order) => ({ ...order }))
    },
    fills: async ({ after, limit }: { after?: string; limit: number }) => {
      await fillsHeld
      if (fillsDown > 0) {
        fillsDown -= 1
        throw new Error('503')
      }
      const page: OkxFillRaw[] = []
      const from = after === undefined ? fills.length : fills.findIndex((fill) => fill.billId === after)
      for (let index = from - 1; index >= 0 && page.length < limit; index -= 1)
        if (!hiddenFills.has(fills[index]!.tradeId)) page.push({ ...fills[index]! })
      return page
    },
    bills: async () => [],
  }
  const outcome = (ordId: string, done: boolean) =>
    done
      ? { kind: 'ok' as const, data: { ordId, clOrdId: '', algoId: ordId } }
      : { kind: 'rejected' as const, code: '51400', message: 'Order does not exist' }
  const cancelById = async (ordId: string) => {
    const order = orders.get(ordId)
    const hanging = order !== undefined && live(order)
    events.push(`cancel ${ordId}`)
    if (hanging && fillsFirst.has(ordId)) okx.fill(ordId, Number(order.sz) - Number(order.accFillSz))
    okx.cancel(ordId)
    return outcome(ordId, hanging && !stuck.has(ordId))
  }
  /** 只减仓的单在这一份仓位里最多能成交多少。 */
  const closable = (side: 'buy' | 'sell', order: { tdMode?: string; posSide?: string }) => {
    const mode = modeOf(order)
    if (refuse.has(mode)) return 0
    if (hedge) return (order.posSide === 'long') === (side === 'sell') ? (legs[legKey(order)] ?? 0) : 0
    return Math.max(0, side === 'sell' ? books[mode] : -books[mode])
  }
  const sentAs = (instId: string, side: string, qty: string, mode?: string, posSide?: string) =>
    [`submit ${instId} ${side} ${qty}`, mode === 'isolated' ? mode : '', posSide ?? ''].filter(Boolean).join(' ')
  /** 只减仓的市价单：最多平到零，剩下的撤掉。 */
  const reduce = (ordId: string) => {
    const order = orders.get(ordId)!
    const size = Math.min(Number(order.sz), closable(order.side as 'buy' | 'sell', order))
    if (size > 0) okx.fill(ordId, size)
    okx.cancel(ordId)
  }
  /** 急停、平仓直接打的写接口；别的下单走 venue。 */
  const trade = {
    cancel: ({ ordId, clOrdId }: { ordId?: string; clOrdId?: string }) =>
      cancelById(ordId ?? [...orders.values()].find((order) => order.clOrdId === clOrdId)?.ordId ?? ''),
    cancelAlgo: ({ algoId }: { algoId: string }) => cancelById(algoId),
    order: async ({ ordId }: { ordId: string }) => ({ kind: 'ok' as const, data: orders.get(ordId) ?? null }),
    algoOrder: async () => ({ kind: 'ok' as const, data: null }),
    submit: async (order: { instId: string; side: 'buy' | 'sell'; sz: string; tdMode?: string; posSide?: string }) => {
      const { instId, side, sz, tdMode, posSide } = order
      events.push(sentAs(instId, side, sz, tdMode, posSide))
      if (closable(side, order) === 0)
        return { kind: 'rejected' as const, code: '51169', message: 'no position to close' }
      const id = place(side, { ...order, ordType: 'market', px: '', reduceOnly: 'true' })
      reduce(id)
      return outcome(id, true)
    },
  } as unknown as OkxTradeRest
  const venue = {
    id: 'inline',
    source: 'sim',
    check: () => ({ ok: true }),
    now: () => time,
    configure: () => {},
    submit(order: {
      id: string
      instrument: string
      side: 'buy' | 'sell'
      type: string
      qty: string
      price: string
      reduceOnly?: boolean
      marginMode?: Mode
      posSide?: 'long' | 'short'
    }) {
      const market = order.type === 'market'
      const instId = order.instrument === INLINE_SPOT_REF ? INLINE_SPOT : INST
      events.push(sentAs(instId, order.side, order.qty, order.marginMode, order.posSide))
      const id = place(order.side, {
        instId,
        clOrdId: clientOrderIdOf(order.id),
        ordType: market ? 'market' : order.type.startsWith('stop') ? 'stop' : 'limit',
        px: order.price ?? '',
        sz: order.qty,
        ...(order.marginMode ? { tdMode: order.marginMode } : {}),
        ...(order.posSide ? { posSide: order.posSide } : {}),
        ...(order.reduceOnly === true ? { reduceOnly: 'true' } : {}),
      })
      if (market && (order.reduceOnly === true || order.posSide) && instId !== INLINE_SPOT) reduce(id)
      else if (market) okx.fill(id, Number(order.qty))
      return { ok: true, pending: true }
    },
    cancel(id: string) {
      const known = [...orders.values()].find((order) => order.clOrdId === clientOrderIdOf(id))
      const ordId = known?.ordId ?? venue.external(id)
      events.push(`cancel ${ordId}`)
      if (cancelDelay > 0) setTimeout(() => okx.cancel(ordId), cancelDelay)
      else okx.cancel(ordId)
      return { ok: true, pending: true }
    },
    /** 台账委托号 → 交易所委托号（在别处下的单）；台账开着时由 start 填上。 */
    external: (_id: string): string => '',
    restore: () => ({ ok: true }),
    knows: () => true,
    lastTime: () => time,
    watch: () => {},
    lastPrice: () => '100',
    dispose: () => {},
    onUpdate: () => () => {},
  }

  /** 起一次服务；connected 等第一份快照进台账。 */
  async function start(path: string) {
    const clock = createManualClock(time)
    clockNow = clock
    const logs: string[] = []
    const scope = createScope(
      [],
      clock,
      (made) =>
        createTrading({
          scope: made,
          path,
          replayVenues: [],
          venues: [
            (lookup) => {
              venue.external = (id) => lookup.order(id)?.exchangeOrderId ?? ''
              return venue as unknown as Venue
            },
          ],
          log: (message, error) =>
            logs.push(
              error === undefined
                ? message
                : `${message} ${error instanceof Error ? error.message : JSON.stringify(error)}`,
            ),
        }),
      { tradeLocked: async () => void events.push('engine.stop') } as unknown as EngineHost,
    )
    const trading = scope.trading!
    trading.addSpecs([SPEC, { ...SPEC, ref: OTHER_REF, base: 'ETH' }, SPOT_SPEC])
    await trading.ready
    const records = {
      accounts: new Map<string, Account>(),
      orders: new Map<string, Order>(),
      trades: new Map<string, Trade>(),
      reconcileRuns: new Map<string, ReconcileRun>(),
    }
    let watchCost = 0
    let watched: (() => void) | null = null
    const call = { role: 'ui' as const, signal: new AbortController().signal, fail: () => {} }
    trading.host.stream('ledger.watch', {}, {
      ...call,
      data: (body: unknown) => {
        for (const item of body as LedgerWatchItem[]) {
          if (item.type !== 'record') continue
          const map = (records as Record<string, Map<string, unknown>>)[item.kind]
          const { id, deletedAt } = item.record as { id: string; deletedAt?: number | null }
          if (deletedAt) map?.delete(id)
          else map?.set(id, item.record)
        }
        const from = performance.now()
        while (performance.now() - from < watchCost);
        watched?.()
      },
    } as never)
    const vault = createMemoryVault()
    vault.write(vaultNameOf('c1'), { provider: 'okx', env: 'demo', credentials: FAKE_CREDENTIALS })
    let up: ((state: 'up' | 'down') => void) | null = null
    const manager = createOkxAccountManager({
      retryClock: createRetryClock(),
      vault,
      makeRest: () => ({ ...rest, urgent: rest }),
      makeTrade: () => trade,
      makeStream: () => ({
        onLink: (on) => {
          up = on
          return () => {}
        },
        start: (on) => {
          listener = on
          up?.('up')
        },
        close: () => {
          listener = null
        },
      }),
      metas: async () => {
        directoryReads += 1
        if (directoryDown > 0) {
          directoryDown -= 1
          throw new Error('503')
        }
        return new Map([
          [INLINE_REF, META],
          [OTHER_REF, { ...META, instId: INLINE_OTHER, ref: OTHER_REF, base: 'ETH' }],
          [INLINE_SPOT_REF, { ...META, instId: INLINE_SPOT, ref: INLINE_SPOT_REF, product: 'spot', base: 'ETH' }],
        ])
      },
      retryMs: () => 1,
      now: () => time,
      log: (message) => logs.push(message),
    })
    manager.attachLedger(trading.reports)
    manager.start()
    manager.connect('c1')
    let cids = 0
    const epoch = `${path}:${time}`
    return {
      trading,
      manager,
      records,
      logs,
      /** 界面每收一次推送就占主线程这么久：让回报排起队来。 */
      slowWatch: (ms: number) => void (watchCost = ms),
      /** 界面每收到一次推送就叫一次（在通知里头，同步的）。 */
      onWatch: (run: (() => void) | null) => void (watched = run),
      /** 台账里这一刻有几笔成交：重新订一次读整份（平时推给界面的会歇着合并，不能拿来数）。只等微任务，不让出主线程。 */
      booked: () =>
        new Promise<number>((resolve) => {
          let count = 0
          trading.host.stream('ledger.watch', {}, {
            ...call,
            data: (body: unknown) => {
              for (const item of body as LedgerWatchItem[]) {
                if (item.type === 'record' && item.kind === 'trades') count += 1
                if (item.type === 'synced') resolve(count)
              }
            },
          } as never)
        }),
      /** 台账里这一刻的交易所账户（同 booked，重新读一次）。 */
      accountNow: () =>
        new Promise<Account>((resolve) => {
          trading.host.stream('ledger.watch', {}, {
            ...call,
            data: (body: unknown) => {
              for (const item of body as LedgerWatchItem[])
                if (item.type === 'record' && item.kind === 'accounts' && (item.record as Account).external)
                  resolve(item.record as Account)
            },
          } as never)
        }),
      link: (state: 'up' | 'down') => up?.(state),
      request: (op: string, params: Record<string, unknown> = {}) =>
        trading.host.request(op as never, { cid: `${epoch}:${(cids += 1)}`, ...params }, call) as Promise<{
          ok: boolean
          [key: string]: unknown
        }>,
      close() {
        trading.close()
        manager.close()
      },
    }
  }
  return { ...okx, start }
}
export type InlineOkx = ReturnType<typeof createInlineOkx>
export type InlineService = Awaited<ReturnType<InlineOkx['start']>>
