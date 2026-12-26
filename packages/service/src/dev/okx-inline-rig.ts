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
import { createManualClock } from './manual-clock.ts'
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
export function createInlineOkx(clientOrderIdOf: (orderId: string) => string) {
  const orders = new Map<string, OkxOrderRaw>()
  const fills: OkxFillRaw[] = []
  let position = 0
  let flatAt = 0
  let ids = 0
  /** 每动一次往后走一毫秒，时间不重复。 */
  let time = INLINE_T0
  let price = 100
  let listener: ((push: OkxPrivatePush) => void) | null = null
  /** 现货的币：一共多少、其中被占着多少。 */
  const coins = { total: 0, frozen: 0 }
  const details = () =>
    coins.total === 0
      ? []
      : [
          {
            ccy: 'ETH',
            eq: String(coins.total),
            cashBal: String(coins.total),
            availBal: String(coins.total - coins.frozen),
            availEq: '',
            frozenBal: String(coins.frozen),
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
      if (order.instId === INLINE_SPOT) coins.total += signed
      else position += signed
      if (position === 0) flatAt = time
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
    },
    cancel(ordId: string) {
      const order = orders.get(ordId)
      if (!order || !live(order)) return
      Object.assign(order, { state: 'canceled', uTime: String((time += 1)) })
      push(order)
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
    position: () => position,
    /** 仓位最近一次正好归零的时刻：在它以前挂的止损，服务会自己收掉。 */
    flatAt: () => flatAt,
    /** 交易所的钟往前拨。 */
    pass: (ms: number) => void (time += ms),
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
      return [{ uid: '1', acctLv: '2', posMode: 'net_mode', perm: 'read_only,trade' }]
    },
    balance: async () => [{ totalEq: '1000', uTime: String(time), details: details() }],
    positions: async () => {
      readable()
      return position === 0
        ? []
        : [
            {
              posId: 'P1',
              instId: INST,
              instType: 'SWAP',
              posSide: 'net',
              pos: String(position),
              avgPx: '100',
              markPx: '100',
              upl: '0',
              liqPx: '',
              lever: '1',
              mgnMode: 'cross',
              uTime: String(time),
            },
          ]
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
    recentOrders: async (type: 'SPOT' | 'SWAP') =>
      type === 'SPOT' ? [] : [...orders.values()].filter((order) => !live(order)).map((order) => ({ ...order })),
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
  }
  const outcome = (ordId: string, done: boolean) =>
    done
      ? { kind: 'ok' as const, data: { ordId, clOrdId: '', algoId: ordId } }
      : { kind: 'rejected' as const, code: '51400', message: 'Order does not exist' }
  const cancelById = async (ordId: string) => {
    const order = orders.get(ordId)
    const hanging = order !== undefined && live(order)
    events.push(`cancel ${ordId}`)
    okx.cancel(ordId)
    return outcome(ordId, hanging)
  }
  /** 急停、平仓直接打的写接口；别的下单走 venue。 */
  const trade = {
    cancel: ({ ordId, clOrdId }: { ordId?: string; clOrdId?: string }) =>
      cancelById(ordId ?? [...orders.values()].find((order) => order.clOrdId === clOrdId)?.ordId ?? ''),
    cancelAlgo: ({ algoId }: { algoId: string }) => cancelById(algoId),
    order: async ({ ordId }: { ordId: string }) => ({ kind: 'ok' as const, data: orders.get(ordId) ?? null }),
    algoOrder: async () => ({ kind: 'ok' as const, data: null }),
    submit: async ({ instId, side, sz }: { instId: string; side: 'buy' | 'sell'; sz: string }) => {
      events.push(`submit ${instId} ${side} ${sz}`)
      const id = place(side, { instId, ordType: 'market', px: '', sz, reduceOnly: 'true' })
      okx.fill(id, Number(sz))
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
    }) {
      const market = order.type === 'market'
      const instId = order.instrument === INLINE_SPOT_REF ? INLINE_SPOT : INST
      events.push(`submit ${instId} ${order.side} ${order.qty}`)
      const id = place(order.side, {
        instId,
        clOrdId: clientOrderIdOf(order.id),
        ordType: market ? 'market' : order.type.startsWith('stop') ? 'stop' : 'limit',
        px: order.price ?? '',
        sz: order.qty,
        ...(order.reduceOnly === true || market ? { reduceOnly: 'true' } : {}),
      })
      if (market) okx.fill(id, Number(order.qty))
      return { ok: true, pending: true }
    },
    cancel(id: string) {
      const known = [...orders.values()].find((order) => order.clOrdId === clientOrderIdOf(id))
      const ordId = known?.ordId ?? venue.external(id)
      events.push(`cancel ${ordId}`)
      okx.cancel(ordId)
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
    const clock = createManualClock(INLINE_T0)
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
      vault,
      makeRest: () => rest,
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
