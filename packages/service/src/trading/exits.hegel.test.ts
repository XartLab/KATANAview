// SPDX-License-Identifier: AGPL-3.0-only
import * as hegel from '@hegeldev/hegel'
import { exitLegOf, type Order, type Trade } from '@katanaview/ledger'
import { it, vi } from 'vite-plus/test'
import * as binance from '../dev/binance-trading-rig.ts'
import { exerciseExits, type Exits, type World } from '../dev/exits-machine.ts'
import { until } from '../dev/okx-rig.ts'
import * as okx from '../dev/okx-trading-rig.ts'

// 没送到的改单要过这么久才敢说「没改成」：真的是 6 秒，几十例里等不起。
vi.mock('../exchanges/binance/rules.ts', async (original) => {
  const rules = await original<typeof import('../exchanges/binance/rules.ts')>()
  return {
    ...rules,
    BINANCE_RULES: {
      demo: { ...rules.BINANCE_RULES.demo, landsMs: 300 },
      live: { ...rules.BINANCE_RULES.live, landsMs: 300 },
    },
  }
})

// 一手 0.01 BTC：假 OKX 的一张，假币安也过最小名义额。
const LOT = 0.01
const lots = (qty: number | string) => Math.round(Number(qty) / LOT)
const coins = (qty: number) => (qty * LOT).toFixed(2)
const texts = (exits: { stopLoss?: number | null; takeProfit?: number | null }) =>
  Object.fromEntries(Object.entries(exits).map(([leg, price]) => [leg, price === null ? null : String(price)]))

const isLiveOrder = (order: Order) => ['pending', 'working', 'partial'].includes(order.state)
/** 台账里的仓位和生效中的保护；入场单一手没成交时它带的腿还没生效。 */
function booked(orders: readonly Order[], trades: readonly Trade[]) {
  const byId = new Map(orders.map((order) => [order.id, order]))
  return {
    position: trades.reduce((sum, item) => sum + (item.side === 'buy' ? 1 : -1) * lots(item.qty), 0),
    guards: orders.flatMap((order) => {
      const leg = exitLegOf(order)?.leg
      const entry = byId.get(order.parentId ?? '')
      if (!leg || !isLiveOrder(order) || (entry && isLiveOrder(entry) && Number(entry.filledQty) === 0)) return []
      return [
        {
          id: order.id,
          leg,
          price: Number(leg === 'stopLoss' ? order.stopPrice : order.price),
          qty: lots(Number(order.qty) - Number(order.filledQty)),
          side: order.side,
          reduceOnly: true,
        },
      ]
    }),
  }
}

async function binanceWorld(): Promise<World> {
  const rig = await binance.start()
  const book = rig.fake.accounts[0]!
  const target = () => ({ account: rig.accountOf(0)!.id, instrument: binance.PERP })
  const entry = (side: string, qty: number, exits: Exits) => ({ side, qty: coins(qty), ...texts(exits) })
  const working = () => book.orders.filter((item) => item.status === 'NEW' || item.status === 'PARTIALLY_FILLED')
  return {
    enter: (side, qty, exits) => rig.place({ type: 'market', ...entry(side, qty, exits) }),
    rest: (side, qty, exits) =>
      rig.place({ type: 'limit', price: side === 'buy' ? '59900' : '60100', ...entry(side, qty, exits) }),
    reduce: (qty, whole) =>
      rig.send('position.close', {
        ...target(),
        ref: rig.accountOf(0)!.external!.ref,
        books: [
          {
            mode: 'cross',
            leg: 'net',
            seen: String(book.positions.get('BTCUSDT:BOTH')!.amt),
            ...(whole ? {} : { qty: coins(qty) }),
          },
        ],
      }),
    protect: (change) => rig.send('protection.set', { ...target(), ...texts(change) }),
    cancel: (order) => rig.send('order.cancel', { order }),
    async piecewise(side, qty, first, exits) {
      const placed = await rig.place({
        type: 'limit',
        price: side === 'buy' ? '59900' : '60100',
        ...entry(side, qty, exits),
      })
      if (!placed.ok) return placed
      const known = new Set(book.orders)
      const arrived = () => book.orders.at(-1)
      await until(() => rig.order(placed.id)?.exchangeOrderId != null, '挂上')
      const opened = arrived()!
      known.add(opened)
      book.fill(opened.clientId, Number(coins(first)))
      if (exits.takeProfit !== undefined) {
        await until(() => working().some((item) => item.reduceOnly && !known.has(item)), '止盈挂上')
        const take = working().find((item) => item.reduceOnly && !known.has(item))!
        book.fill(take.clientId, Number(coins(first)))
        await until(() => rig.orders().some((item) => item.exchangeOrderId?.endsWith('#2')), '备好新的一对')
      }
      book.fill(opened.clientId, Number(coins(qty - first)))
      return placed
    },
    amend(order, price, fault) {
      if (fault) rig.fake.fault('PUT', '/fapi/v1/order', fault)
      return rig.send('order.amend', { order, patch: { price: String(price) } })
    },
    dropCancels: () => {
      for (let n = 0; n < 2; n += 1) rig.fake.fault('DELETE', '/fapi/v1/order', 'refuse')
    },
    async reconnect() {
      rig.fake.refuseStreams(true)
      book.dropStreams()
      await until(() => rig.accountOf(0)?.venue?.link === 'disconnected', '断了')
      rig.fake.refuseStreams(false)
      await until(() => rig.accountOf(0)?.venue?.link === 'connected', '连回来')
    },
    estop: () => rig.send('risk.estop', {}),
    moveTo: (price) => rig.fake.setPrice('BTCUSDT', price),
    venue: () => ({
      position: lots(book.positions.get('BTCUSDT:BOTH')?.amt ?? 0),
      guards: [
        ...book.algos
          .filter((item) => item.status === 'NEW')
          .map((item) => ({ ...item, leg: 'stopLoss' as const, price: item.trigger })),
        ...working()
          .filter((item) => item.reduceOnly)
          .map((item) => ({ ...item, leg: 'takeProfit' as const, qty: item.qty - item.filled })),
      ].map((item) => ({
        leg: item.leg,
        price: item.price,
        qty: lots(item.qty),
        side: item.side === 'BUY' ? ('buy' as const) : ('sell' as const),
        reduceOnly: item.reduceOnly,
      })),
      opening: working().filter((item) => !item.reduceOnly).length,
    }),
    ledger: () => booked(rig.orders(), rig.trades()),
    stop: binance.stop,
  }
}

async function okxWorld(): Promise<World> {
  const rig = await okx.start()
  const { account } = rig.okx
  const target = { account: rig.accountId, instrument: okx.BTC_PERP }
  const position = () => Number(account.positionSize('BTC-USDT-SWAP'))
  const entry = (side: string, qty: number, exits: Exits) => ({ side, qty: coins(qty), ...texts(exits) })
  const ledgerAccount = () => rig.records.accounts.get(rig.accountId)!
  return {
    enter: (side, qty, exits) => rig.placeReady({ type: 'market', ...entry(side, qty, exits) }),
    rest: (side, qty, exits) =>
      rig.placeReady({ type: 'limit', price: side === 'buy' ? '59900' : '60100', ...entry(side, qty, exits) }),
    reduce: (qty, whole) =>
      rig.send('position.close', {
        ...target,
        ref: ledgerAccount().external!.ref,
        books: [{ mode: 'cross', leg: 'net', seen: coins(position()), ...(whole ? {} : { qty: coins(qty) }) }],
      }),
    protect: (change) => rig.send('protection.set', { ...target, ...texts(change) }),
    cancel: (order) => rig.send('order.cancel', { order }),
    async reconnect() {
      rig.manager.disconnect('c1')
      await until(() => ledgerAccount().venue?.link === 'disconnected', '断了')
      rig.manager.connect('c1')
      await until(() => rig.manager.tradeSession() !== null, '能下单')
      await until(() => ledgerAccount().venue?.link === 'connected', '连回来')
    },
    estop: () => rig.send('risk.estop', {}),
    venue: () => {
      const { algos, orders } = account.resting()
      return {
        position: position(),
        // 一张算法单可以同时带止盈和止损
        guards: algos.flatMap(({ side, sz, reduceOnly, slTriggerPx, tpTriggerPx }) => [
          ...(slTriggerPx
            ? [{ leg: 'stopLoss' as const, price: Number(slTriggerPx), qty: Number(sz), side, reduceOnly }]
            : []),
          ...(tpTriggerPx
            ? [{ leg: 'takeProfit' as const, price: Number(tpTriggerPx), qty: Number(sz), side, reduceOnly }]
            : []),
        ]),
        opening: orders.length,
      }
    },
    ledger: () => booked(rig.orders(), rig.trades()),
    stop: okx.stop,
  }
}

async function paperWorld(): Promise<World> {
  const rig = await okx.start()
  const opened = await rig.send('account.paper.open', {
    input: { name: '模拟', market: 'crypto', initialCash: '100000', slippageBps: '0' },
  })
  const account = opened.id!
  const target = { account, instrument: okx.BTC_PERP }
  const mine = <T extends { accountId: string }>(rows: T[]) => rows.filter((item) => item.accountId === account)
  let prints = 0
  let last = 60_000
  /** 模拟盘靠逐笔成交撮合：推一笔量足够大的。 */
  const print = (price: number) => {
    prints += 1
    rig.okx.push('trades', 'BTC-USDT-SWAP', {
      data: [
        {
          instId: 'BTC-USDT-SWAP',
          tradeId: String(prints),
          px: String(price),
          sz: '1000000',
          side: 'sell',
          ts: String(Date.now() + prints),
        },
      ],
    })
  }
  // 有单才会订逐笔，所以一直推着
  const ticking = setInterval(() => print(last), 5)
  const ledger = () => booked(mine(rig.orders()), mine(rig.trades()))
  const entry = (side: string, qty: number, exits: Exits) => ({ account, side, qty: coins(qty), ...texts(exits) })
  return {
    enter: (side, qty, exits) => rig.placeReady({ type: 'market', ...entry(side, qty, exits) }),
    rest: (side, qty, exits) =>
      rig.placeReady({ type: 'limit', price: side === 'buy' ? '59900' : '60100', ...entry(side, qty, exits) }),
    // 模拟盘的部分平仓，界面发的是一张只减仓的市价单
    reduce: (qty, whole) =>
      whole
        ? rig.send('position.close', target)
        : rig.place({
            account,
            type: 'market',
            side: ledger().position > 0 ? 'sell' : 'buy',
            qty: coins(qty),
            reduceOnly: true,
          }),
    protect: (change) => rig.send('protection.set', { ...target, ...texts(change) }),
    cancel: (order) => rig.send('order.cancel', { order }),
    estop: () => rig.send('risk.estop', {}),
    moveTo: (price) => void (last = price),
    // 模拟盘就在本机撮合，台账上的单就是场上的单
    venue: () => ({
      ...ledger(),
      opening: mine(rig.orders()).filter((order) => isLiveOrder(order) && !exitLegOf(order) && !order.reduceOnly)
        .length,
    }),
    ledger,
    async stop() {
      clearInterval(ticking)
      await okx.stop()
    },
  }
}

// 三个场子各跑 30 例、每例最多 12 步，本机合计约半分钟（2026-12-30）；#3581 的两个旧 bug 改回去，第 1～56 例能抓到。
// 改到止盈止损的大块时多跑一些：EXITS_CASES=500。CI 上 Hegel 自己固定种子，每次是同一批用例；本机每次换一批。
const settings: hegel.Settings = {
  testCases: Number(process.env.EXITS_CASES ?? 30),
  // 一例要起一个假交易所、走十几个网络来回，本来就慢
  suppressHealthCheck: [hegel.HealthCheck.TooSlow],
}
const STEPS = 12
// 平时几十秒；红了要把用例缩到最小，每试一次都得等满对不上的那一秒半
const TIMEOUT = 600_000

it.each([
  ['币安永续', binanceWorld],
  ['OKX 永续', okxWorld],
  ['模拟盘永续', paperWorld],
])(
  '%s：随便怎么开、平、改、撤、断线、急停，止盈止损都跟用户要的一样',
  (_name, start) => hegel.testAsync((tc) => exerciseExits(tc, start, STEPS), settings),
  TIMEOUT,
)
