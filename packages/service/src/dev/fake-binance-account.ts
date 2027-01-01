// SPDX-License-Identifier: AGPL-3.0-only
// 假的币安账户（HTTP + WebSocket，本地起）：现货与 U 本位合约两个钱包，会验签、会撮合、会推送。给测试和开发入口用，不连真币安。
// 只模仿 exchanges/binance/account/ 用到的那一部分；字段名、错误码照各接口的文档（出处见那边的 rest.ts、stream.ts）。
// 撮合很粗：价格由 setPrice 给，市价单按它全部成交，限价单、条件单碰到就全部成交；要部分成交用 fill。
import { createRateMeter } from '../exchanges/rate-rules.ts'
import { BINANCE_RULES } from '../exchanges/binance/rules.ts'
import { createHmac, randomUUID } from 'node:crypto'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo, Socket } from 'node:net'
import { WebSocketServer, type WebSocket } from 'ws'
import type { AccountEndpoints } from '../exchanges/binance/account/endpoints.ts'
import { listenFake } from './listen-fake.ts'

type Product = 'spot' | 'perp'
type Params = Record<string, string | undefined>
type Body = Record<string, unknown>
export type FakeKey = { apiKey: string; apiSecret: string }

export const FAKE_BINANCE_KEYS: readonly FakeKey[] = [
  { apiKey: 'fake-binance-key-one', apiSecret: 'fake-binance-secret-one' },
  { apiKey: 'fake-binance-key-two', apiSecret: 'fake-binance-secret-two' },
]

type Order = {
  product: Product
  symbol: string
  orderId: number
  clientId: string
  side: string
  type: string
  origType: string
  tif: string
  qty: number
  price: number
  stopPrice: number
  filled: number
  quote: number
  status: string
  reduceOnly: boolean
  positionSide: string
  time: number
  updateTime: number
}
type Algo = {
  algoId: number
  clientAlgoId: string
  symbol: string
  side: string
  positionSide: string
  type: string
  qty: number
  price: number
  trigger: number
  workingType: string
  tif: string
  reduceOnly: boolean
  status: string
  actualOrderId: number
  time: number
  updateTime: number
}
type FillRow = {
  product: Product
  symbol: string
  id: number
  orderId: number
  price: number
  qty: number
  commission: number
  asset: string
  time: number
  side: string
  maker: boolean
}
export type Write = { account: number; method: string; path: string; params: Params }

class Refuse extends Error {
  readonly status: number
  readonly code: number
  constructor(code: number, message: string, status = 400) {
    super(message)
    this.code = code
    this.status = status
  }
}

export const BASES = ['BTC', 'ETH']
const SPOT_FEE = 0.001
const PERP_FEE = 0.0005
const LEVERAGE = 10
const text = (value: number) => String(Number(value.toPrecision(14)))

export type FakeBinanceAccounts = Awaited<ReturnType<typeof startFakeBinanceAccounts>>

function createAccount(index: number, key: FakeKey, prices: Map<string, number>, nextId: () => number) {
  const orders: Order[] = []
  const algos: Algo[] = []
  const fills: FillRow[] = []
  const fundingIncomes: {
    symbol: string
    incomeType: 'FUNDING_FEE'
    income: string
    asset: string
    time: number
    tranId: number
    hiddenCalls: number
  }[] = []
  const deposits: {
    id: string
    amount: string
    coin: string
    status: number
    insertTime: number
    completeTime: number
    walletType: number
    hiddenCalls: number
  }[] = []
  const withdrawals: {
    id: string
    amount: string
    transactionFee: string
    coin: string
    status: number
    applyTime: string
    completeTime: string
    time: number
    walletType: number
    hiddenCalls: number
  }[] = []
  const universalTransfers: {
    asset: string
    amount: string
    type: string
    status: string
    tranId: number
    timestamp: number
    hiddenCalls: number
  }[] = []
  const utcString = (ms: number) => new Date(ms).toISOString().slice(0, 19).replace('T', ' ')
  const spot = new Map([
    ['USDT', { free: 10_000, locked: 0 }],
    ['BTC', { free: 1, locked: 0 }],
  ])
  const positions = new Map<string, { symbol: string; side: string; amt: number; entry: number; time: number }>()
  const wallet = { usdt: 10_000 }
  const settings = {
    dual: false,
    canTrade: true,
    perpAllowed: true,
    walletAllowed: true,
    uid: 7_000_001 + index,
  }
  const spotSockets = new Map<WebSocket, number>()
  const perpSockets = new Set<WebSocket>()
  let listenKey: string | null = null
  let muted = false

  const live = (order: Order) => order.status === 'NEW' || order.status === 'PARTIALLY_FILLED'
  const priceOf = (symbol: string) => prices.get(symbol) ?? 0
  const send = (product: Product, event: Body) => {
    if (muted) return
    if (product === 'perp') for (const socket of perpSockets) socket.send(JSON.stringify(event))
    else for (const [socket, id] of spotSockets) socket.send(JSON.stringify({ subscriptionId: id, event }))
  }
  const pushFunds = (product: Product) =>
    send(product, { e: product === 'spot' ? 'outboundAccountPosition' : 'ACCOUNT_UPDATE', E: Date.now() })

  function report(order: Order, kind: string, fill?: FillRow, cancelId?: string) {
    const common = {
      s: order.symbol,
      S: order.side,
      f: order.tif,
      q: text(order.qty),
      p: text(order.price),
      x: kind,
      X: order.status,
      i: order.orderId,
      l: text(fill?.qty ?? 0),
      z: text(order.filled),
      L: text(fill?.price ?? 0),
      n: fill ? text(fill.commission) : order.product === 'spot' ? '0' : undefined,
      N: fill ? fill.asset : order.product === 'spot' ? null : undefined,
      T: order.updateTime,
      t: fill?.id ?? -1,
      m: fill?.maker ?? false,
    }
    if (order.product === 'spot')
      send('spot', {
        ...common,
        e: 'executionReport',
        E: Date.now(),
        o: order.type,
        c: cancelId ?? order.clientId,
        C: cancelId ? order.clientId : '',
        Z: text(order.quote),
        O: order.time,
      })
    else
      send('perp', {
        e: 'ORDER_TRADE_UPDATE',
        E: Date.now(),
        o: {
          ...common,
          c: order.clientId,
          o: order.type,
          ot: order.origType,
          ap: text(order.filled > 0 ? order.quote / order.filled : 0),
          sp: text(order.stopPrice),
          R: order.reduceOnly,
          ps: order.positionSide,
          cp: false,
        },
      })
  }

  const baseOf = (symbol: string) => symbol.replace(/USDT$/, '')
  const coin = (asset: string) => {
    let row = spot.get(asset)
    if (!row) spot.set(asset, (row = { free: 0, locked: 0 }))
    return row
  }
  /** 挂着的现货单冻结的那份。 */
  const holdOf = (order: Order) =>
    order.side === 'SELL'
      ? { asset: baseOf(order.symbol), amount: order.qty - order.filled }
      : { asset: 'USDT', amount: (order.qty - order.filled) * (order.price || order.stopPrice) }
  const hold = (order: Order, sign: 1 | -1) => {
    const { asset, amount } = holdOf(order)
    const row = coin(asset)
    row.free -= sign * amount
    row.locked += sign * amount
  }

  /** 成交 qty 这么多。 */
  function fillOrder(order: Order, qty: number, price: number, maker: boolean) {
    if (order.product === 'spot' && order.type !== 'MARKET') hold(order, -1)
    order.filled += qty
    order.quote += qty * price
    order.updateTime = Date.now()
    order.status = order.filled >= order.qty - 1e-12 ? 'FILLED' : 'PARTIALLY_FILLED'
    const buy = order.side === 'BUY'
    let commission = qty * price * PERP_FEE
    let asset = 'USDT'
    if (order.product === 'spot') {
      asset = buy ? baseOf(order.symbol) : 'USDT'
      commission = (buy ? qty : qty * price) * SPOT_FEE
      coin(baseOf(order.symbol)).free += buy ? qty : -qty
      coin('USDT').free += buy ? -qty * price : qty * price
      coin(asset).free -= commission
      if (live(order)) hold(order, 1)
    } else {
      wallet.usdt -= commission
      move(order, buy ? qty : -qty, price)
    }
    const row: FillRow = {
      product: order.product,
      symbol: order.symbol,
      id: nextId(),
      orderId: order.orderId,
      price,
      qty,
      commission,
      asset,
      time: order.updateTime,
      side: order.side,
      maker,
    }
    fills.push(row)
    report(order, 'TRADE', row)
    pushFunds(order.product)
  }
  function move(order: Pick<Order, 'symbol' | 'positionSide'>, delta: number, price: number) {
    const id = `${order.symbol}:${order.positionSide}`
    const held = positions.get(id) ?? {
      symbol: order.symbol,
      side: order.positionSide,
      amt: 0,
      entry: 0,
      time: 0,
    }
    const opens = held.amt === 0 || Math.sign(held.amt) === Math.sign(delta)
    if (opens) held.entry = (held.entry * Math.abs(held.amt) + price * Math.abs(delta)) / Math.abs(held.amt + delta)
    else {
      const closed = Math.min(Math.abs(delta), Math.abs(held.amt))
      wallet.usdt += closed * (price - held.entry) * Math.sign(held.amt)
      if (Math.abs(delta) > Math.abs(held.amt)) held.entry = price
    }
    held.amt = Number((held.amt + delta).toFixed(10))
    held.time = Date.now()
    positions.set(id, held)
  }

  /** 只减仓的单还能平多少。 */
  const reducible = (order: Order) => {
    const held = positions.get(`${order.symbol}:${order.positionSide}`)?.amt ?? 0
    return (order.side === 'SELL') === held > 0 ? Math.abs(held) : 0
  }
  const crosses = (order: Order) => {
    const price = priceOf(order.symbol)
    return order.side === 'BUY' ? price <= order.price : price >= order.price
  }
  const spotStop = (order: Order) => order.product === 'spot' && order.type.startsWith('STOP') && order.status === 'NEW'
  const reached = (side: string, trigger: number, price: number) =>
    side === 'BUY' ? price >= trigger : price <= trigger

  function finish(order: Order, status: string, cancelId?: string) {
    if (order.product === 'spot') hold(order, -1)
    order.status = status
    order.updateTime = Date.now()
    report(order, status === 'EXPIRED' ? 'EXPIRED' : 'CANCELED', undefined, cancelId)
    pushFunds(order.product)
  }

  /** 收下一张单：够价就成交，IOC / FOK 没成交的作废。 */
  function accept(order: Order) {
    orders.push(order)
    const market = order.type === 'MARKET'
    if (order.product === 'spot' && !market) hold(order, 1)
    report(order, 'NEW')
    if (spotStop(order)) return
    const qty = order.reduceOnly ? Math.min(order.qty, reducible(order)) : order.qty
    if (market || crosses(order)) {
      if (qty > 0) fillOrder(order, qty, market ? priceOf(order.symbol) : order.price, false)
      if (live(order)) finish(order, 'EXPIRED')
    } else if (order.tif === 'IOC' || order.tif === 'FOK') finish(order, 'EXPIRED')
  }

  const number = (value: string | undefined) => (value === undefined ? 0 : Number(value))
  function placeOrder(product: Product, params: Params): Order {
    if (!settings.canTrade) throw new Refuse(-2015, 'Invalid API-key, IP, or permissions for action.', 401)
    const { symbol = '', side = '', type = '' } = params
    const price = number(params.price)
    const order: Order = {
      product,
      symbol,
      orderId: nextId(),
      clientId: params.newClientOrderId ?? `web_${randomUUID().slice(0, 8)}`,
      side,
      type,
      origType: type,
      tif: params.timeInForce ?? 'GTC',
      qty: number(params.quantity),
      price,
      stopPrice: number(params.stopPrice),
      filled: 0,
      quote: 0,
      status: 'NEW',
      reduceOnly: params.reduceOnly === 'true',
      positionSide: params.positionSide ?? 'BOTH',
      time: Date.now(),
      updateTime: Date.now(),
    }
    if (!priceOf(symbol)) throw new Refuse(-1121, 'Invalid symbol.')
    if (!(order.qty > 0)) throw new Refuse(-1013, 'Filter failure: LOT_SIZE')
    if (product === 'perp') checkLeg(order)
    if (orders.some((item) => item.clientId === order.clientId && live(item)))
      throw new Refuse(-2010, 'Duplicate order sent.')
    if (product === 'spot') {
      const need = type === 'MARKET' && side === 'BUY' ? order.qty * priceOf(symbol) : holdOf(order).amount
      if (coin(holdOf(order).asset).free < need)
        throw new Refuse(-2010, 'Account has insufficient balance for requested action.')
    }
    if ((order.tif === 'GTX' || type === 'LIMIT_MAKER') && crosses(order))
      throw new Refuse(product === 'spot' ? -2010 : -5022, 'Order would immediately match and take.')
    accept(order)
    return order
  }
  function checkLeg(order: Pick<Order, 'positionSide' | 'reduceOnly' | 'symbol' | 'side'>) {
    if (settings.dual === (order.positionSide === 'BOTH'))
      throw new Refuse(-4061, "Order's position side does not match user's setting.")
    if (settings.dual && order.reduceOnly) throw new Refuse(-1106, "Parameter 'reduceonly' sent when not required.")
    if (order.reduceOnly && reducible(order as Order) === 0) throw new Refuse(-2022, 'ReduceOnly Order is rejected.')
  }

  /** 真币安的历史只留几天：合约的历史委托一次只给近 7 天；撤掉、作废又一笔没成交的 3 天后哪里都查不到。 */
  const forgotten = (row: { status: string; filled?: number; time: number }) =>
    (row.status === 'CANCELED' || row.status === 'EXPIRED') && !row.filled && row.time < Date.now() - 3 * 86_400_000
  const findOrder = (product: Product, params: Params, name = 'origClientOrderId') => {
    const found = orders.findLast(
      (item) =>
        item.product === product &&
        item.symbol === params.symbol &&
        !forgotten(item) &&
        (params.orderId ? item.orderId === Number(params.orderId) : item.clientId === params[name]),
    )
    return found ?? null
  }
  const cancelOrder = (product: Product, params: Params, name?: string) => {
    const order = findOrder(product, params, name)
    if (!order || !live(order)) throw new Refuse(-2011, 'Unknown order sent.')
    finish(order, 'CANCELED', randomUUID().replaceAll('-', '').slice(0, 22))
    return order
  }

  // ---- 合约条件单 ----

  const algoReport = (algo: Algo) =>
    send('perp', {
      e: 'ALGO_UPDATE',
      E: Date.now(),
      o: {
        caid: algo.clientAlgoId,
        aid: algo.algoId,
        at: 'CONDITIONAL',
        o: algo.type,
        s: algo.symbol,
        S: algo.side,
        ps: algo.positionSide,
        f: algo.tif,
        q: text(algo.qty),
        X: algo.status,
        ai: algo.actualOrderId ? String(algo.actualOrderId) : '',
        tp: text(algo.trigger),
        p: text(algo.price),
        R: algo.reduceOnly,
      },
    })
  const setAlgo = (algo: Algo, status: string) => {
    algo.status = status
    algo.updateTime = Date.now()
    algoReport(algo)
  }
  function placeAlgo(params: Params): Algo {
    if (!settings.canTrade) throw new Refuse(-2015, 'Invalid API-key, IP, or permissions for action.', 401)
    const algo: Algo = {
      algoId: nextId(),
      clientAlgoId: params.clientAlgoId ?? `web_${randomUUID().slice(0, 8)}`,
      symbol: params.symbol ?? '',
      side: params.side ?? '',
      positionSide: params.positionSide ?? 'BOTH',
      type: params.type ?? '',
      qty: number(params.quantity),
      price: number(params.price),
      trigger: number(params.triggerPrice),
      workingType: params.workingType ?? 'CONTRACT_PRICE',
      tif: params.timeInForce ?? 'GTC',
      reduceOnly: params.reduceOnly === 'true',
      status: 'NEW',
      actualOrderId: 0,
      time: Date.now(),
      updateTime: Date.now(),
    }
    if (params.algoType !== 'CONDITIONAL') throw new Refuse(-1102, "Mandatory parameter 'algotype' was not sent.")
    if (settings.dual === (algo.positionSide === 'BOTH'))
      throw new Refuse(-4061, "Order's position side does not match user's setting.")
    if (settings.dual && algo.reduceOnly) throw new Refuse(-1106, "Parameter 'reduceonly' sent when not required.")
    if (algos.some((item) => item.clientAlgoId === algo.clientAlgoId && item.status === 'NEW'))
      throw new Refuse(-4116, 'ClientOrderId is duplicated.')
    if (reached(algo.side, algo.trigger, priceOf(algo.symbol)))
      throw new Refuse(-2021, 'Order would immediately trigger.')
    algos.push(algo)
    algoReport(algo)
    return algo
  }
  const findAlgo = (params: Params) =>
    algos.findLast((item) =>
      params.algoId ? item.algoId === Number(params.algoId) : item.clientAlgoId === params.clientAlgoId,
    )
  function trigger(algo: Algo) {
    setAlgo(algo, 'TRIGGERING')
    const order: Order = {
      product: 'perp',
      symbol: algo.symbol,
      orderId: nextId(),
      // 触发出来的那张的客户端号是币安自己起的，不是我们的
      clientId: `algo_${algo.algoId}`,
      side: algo.side,
      type: algo.type === 'STOP' ? 'LIMIT' : 'MARKET',
      origType: algo.type,
      tif: algo.tif,
      qty: algo.qty,
      price: algo.price,
      stopPrice: algo.trigger,
      filled: 0,
      quote: 0,
      status: 'NEW',
      reduceOnly: algo.reduceOnly,
      positionSide: algo.positionSide,
      time: Date.now(),
      updateTime: Date.now(),
    }
    algo.actualOrderId = order.orderId
    // 委托的推送先到、条件单的后到：连接器得先压着它
    accept(order)
    setAlgo(algo, 'TRIGGERED')
  }

  /** 价格变了：碰到的条件单触发，碰到的限价单成交。 */
  function onPrice(symbol: string) {
    const price = priceOf(symbol)
    for (const algo of algos.filter((item) => item.symbol === symbol && item.status === 'NEW'))
      if (reached(algo.side, algo.trigger, price)) trigger(algo)
    for (const order of orders.filter((item) => item.symbol === symbol && live(item))) {
      if (spotStop(order)) {
        if (!reached(order.side, order.stopPrice, price)) continue
        if (order.type === 'STOP_LOSS') {
          fillOrder(order, order.qty, price, false)
          continue
        }
      }
      if (order.price > 0 && crosses(order)) fillOrder(order, order.qty - order.filled, order.price, true)
    }
    if ([...positions.values()].some((item) => item.symbol === symbol && item.amt !== 0)) pushFunds('perp')
  }

  // ---- 查询的样子 ----

  const orderBody = (order: Order): Body => ({
    symbol: order.symbol,
    orderId: order.orderId,
    clientOrderId: order.clientId,
    price: text(order.price),
    origQty: text(order.qty),
    executedQty: text(order.filled),
    status: order.status,
    timeInForce: order.tif,
    type: order.type,
    side: order.side,
    stopPrice: text(order.stopPrice),
    time: order.time,
    updateTime: order.updateTime,
    ...(order.product === 'spot'
      ? { orderListId: -1, cummulativeQuoteQty: text(order.quote) }
      : {
          avgPrice: text(order.filled > 0 ? order.quote / order.filled : 0),
          origType: order.origType,
          reduceOnly: order.reduceOnly,
          closePosition: false,
          positionSide: order.positionSide,
        }),
  })
  const algoBody = (algo: Algo): Body => ({
    algoId: algo.algoId,
    clientAlgoId: algo.clientAlgoId,
    algoType: 'CONDITIONAL',
    orderType: algo.type,
    symbol: algo.symbol,
    side: algo.side,
    positionSide: algo.positionSide,
    timeInForce: algo.tif,
    quantity: text(algo.qty),
    algoStatus: algo.status,
    triggerPrice: text(algo.trigger),
    price: text(algo.price),
    workingType: algo.workingType,
    reduceOnly: algo.reduceOnly,
    closePosition: false,
    actualOrderId: algo.actualOrderId ? String(algo.actualOrderId) : '',
    createTime: algo.time,
    updateTime: algo.updateTime,
  })
  const heldPositions = () => [...positions.values()].filter((item) => item.amt !== 0)
  const pnlOf = (item: { symbol: string; amt: number; entry: number }) => item.amt * (priceOf(item.symbol) - item.entry)
  const tradesOf = (product: Product, params: Params, window: number) => {
    const limit = Number(params.limit ?? 500)
    const rows = fills.filter((item) => item.product === product && item.symbol === params.symbol)
    if (params.fromId && params.startTime) throw new Refuse(-1128, 'Combination of optional parameters invalid.')
    if (params.fromId) return rows.filter((item) => item.id >= Number(params.fromId)).slice(0, limit)
    if (!params.startTime) return rows.slice(-limit)
    const start = Number(params.startTime)
    const end = Number(params.endTime)
    if (end - start > window) throw new Refuse(-1127, 'More than allowed hours between startTime and endTime.')
    return rows.filter((item) => item.time >= start && item.time <= end).slice(0, limit)
  }

  function handle(method: string, path: string, params: Params): unknown {
    const route = `${method} ${path}`
    if (path.startsWith('/fapi/') && !settings.perpAllowed)
      throw new Refuse(-2015, 'Invalid API-key, IP, or permissions for action.', 401)
    if (
      !settings.walletAllowed &&
      (path === '/sapi/v1/capital/deposit/hisrec' ||
        path === '/sapi/v1/capital/withdraw/history' ||
        path === '/sapi/v1/asset/transfer')
    )
      throw new Refuse(-2015, 'Invalid API-key, IP, or permissions for action.', 401)
    const product: Product = path.startsWith('/fapi/') ? 'perp' : 'spot'
    const mine = orders.filter((item) => item.product === product)
    switch (route) {
      case 'GET /api/v3/account':
        return {
          uid: settings.uid,
          canTrade: settings.canTrade,
          balances: [...spot]
            .filter(([, row]) => row.free + row.locked !== 0)
            .map(([asset, row]) => ({ asset, free: text(row.free), locked: text(row.locked) })),
        }
      case 'GET /sapi/v1/account/apiRestrictions':
        return {
          enableWithdrawals: false,
          enableSpotAndMarginTrading: settings.canTrade,
          enableFutures: settings.canTrade,
        }
      case 'GET /sapi/v1/capital/deposit/hisrec': {
        const start = params.startTime ? Number(params.startTime) : 0
        const end = params.endTime ? Number(params.endTime) : Number.POSITIVE_INFINITY
        const offset = Number(params.offset ?? 0)
        const limit = Math.min(Number(params.limit ?? 1000), 1000)
        const visible: Omit<(typeof deposits)[number], 'hiddenCalls'>[] = []
        for (const item of deposits) {
          // 币安 deposit/hisrec 按提交时间（insertTime）过滤，而不是完成时间（completeTime）。
          if (item.insertTime < start || item.insertTime > end) continue
          if (item.hiddenCalls > 0) {
            item.hiddenCalls -= 1
            continue
          }
          visible.push({
            id: item.id,
            amount: item.amount,
            coin: item.coin,
            status: item.status,
            insertTime: item.insertTime,
            completeTime: item.completeTime,
            walletType: item.walletType,
          })
        }
        return visible.slice(offset, offset + limit)
      }
      case 'GET /sapi/v1/capital/withdraw/history': {
        const start = params.startTime ? Number(params.startTime) : 0
        const end = params.endTime ? Number(params.endTime) : Number.POSITIVE_INFINITY
        const offset = Number(params.offset ?? 0)
        const limit = Math.min(Number(params.limit ?? 1000), 1000)
        const visible: Omit<(typeof withdrawals)[number], 'hiddenCalls' | 'time'>[] = []
        for (const item of withdrawals) {
          if (item.time < start || item.time > end) continue
          if (item.hiddenCalls > 0) {
            item.hiddenCalls -= 1
            continue
          }
          visible.push({
            id: item.id,
            amount: item.amount,
            transactionFee: item.transactionFee,
            coin: item.coin,
            status: item.status,
            applyTime: item.applyTime,
            completeTime: item.completeTime,
            walletType: item.walletType,
          })
        }
        return visible.slice(offset, offset + limit)
      }
      case 'GET /sapi/v1/asset/transfer': {
        const type = params.type ?? ''
        const start = params.startTime ? Number(params.startTime) : 0
        const end = params.endTime ? Number(params.endTime) : Number.POSITIVE_INFINITY
        const current = Math.max(1, Number(params.current ?? 1))
        const size = Math.min(Number(params.size ?? 10), 100)
        const visible: Omit<(typeof universalTransfers)[number], 'hiddenCalls'>[] = []
        for (const item of universalTransfers) {
          if (item.type !== type || item.timestamp < start || item.timestamp > end) continue
          if (item.hiddenCalls > 0) {
            item.hiddenCalls -= 1
            continue
          }
          visible.push({
            asset: item.asset,
            amount: item.amount,
            type: item.type,
            status: item.status,
            tranId: item.tranId,
            timestamp: item.timestamp,
          })
        }
        const from = (current - 1) * size
        return { total: visible.length, rows: visible.slice(from, from + size) }
      }
      case 'GET /fapi/v1/accountConfig':
        return { canTrade: settings.canTrade, dualSidePosition: settings.dual, multiAssetsMargin: false }
      case 'GET /fapi/v3/account': {
        const pnl = heldPositions().reduce((sum, item) => sum + pnlOf(item), 0)
        const margin = heldPositions().reduce(
          (sum, item) => sum + (Math.abs(item.amt) * priceOf(item.symbol)) / LEVERAGE,
          0,
        )
        return {
          totalMarginBalance: text(wallet.usdt + pnl),
          assets: [
            {
              asset: 'USDT',
              walletBalance: text(wallet.usdt),
              unrealizedProfit: text(pnl),
              marginBalance: text(wallet.usdt + pnl),
              initialMargin: text(margin),
              availableBalance: text(wallet.usdt + pnl - margin),
              crossWalletBalance: text(wallet.usdt),
              crossUnPnl: text(pnl),
            },
          ],
        }
      }
      case 'GET /fapi/v3/positionRisk':
        return heldPositions().map((item) => {
          const notional = Math.abs(item.amt) * priceOf(item.symbol)
          return {
            symbol: item.symbol,
            positionSide: item.side,
            positionAmt: text(item.amt),
            entryPrice: text(item.entry),
            markPrice: text(priceOf(item.symbol)),
            unRealizedProfit: text(pnlOf(item)),
            liquidationPrice: '0',
            isolatedMargin: '0',
            isolatedWallet: '0',
            marginAsset: 'USDT',
            initialMargin: text(notional / LEVERAGE),
            maintMargin: text(notional * 0.004),
            updateTime: item.time,
          }
        })
      case 'GET /fapi/v1/symbolConfig':
        return BASES.map((base) => ({ symbol: `${base}USDT`, marginType: 'CROSSED', leverage: LEVERAGE }))
      case 'GET /api/v3/openOrders':
      case 'GET /fapi/v1/openOrders':
        return mine.filter(live).map(orderBody)
      case 'GET /api/v3/allOrders':
      case 'GET /fapi/v1/allOrders':
        return mine
          .filter((item) => item.symbol === params.symbol && !forgotten(item))
          .filter((item) => product === 'spot' || item.time > Date.now() - 7 * 86_400_000)
          .map(orderBody)
      case 'GET /fapi/v1/openAlgoOrders':
        return algos.filter((item) => item.status === 'NEW').map(algoBody)
      case 'GET /fapi/v1/allAlgoOrders':
        return algos.filter((item) => item.symbol === params.symbol && !forgotten(item)).map(algoBody)
      case 'GET /api/v3/myTrades':
        return tradesOf('spot', params, 86_400_000).map((item) => ({
          symbol: item.symbol,
          id: item.id,
          orderId: item.orderId,
          price: text(item.price),
          qty: text(item.qty),
          commission: text(item.commission),
          commissionAsset: item.asset,
          time: item.time,
          isBuyer: item.side === 'BUY',
          isMaker: item.maker,
        }))
      case 'GET /fapi/v1/userTrades':
        return tradesOf('perp', params, 7 * 86_400_000).map((item) => ({
          symbol: item.symbol,
          id: item.id,
          orderId: item.orderId,
          price: text(item.price),
          qty: text(item.qty),
          commission: text(item.commission),
          commissionAsset: item.asset,
          time: item.time,
          side: item.side,
          maker: item.maker,
        }))
      case 'GET /fapi/v1/income': {
        const start = params.startTime ? Number(params.startTime) : 0
        const end = params.endTime ? Number(params.endTime) : Number.POSITIVE_INFINITY
        const limit = Math.min(Number(params.limit ?? 100), 1000)
        const commissions = fills
          .filter((item) => item.product === 'perp' && item.time >= start && item.time <= end)
          .map((item) => ({
            symbol: item.symbol,
            incomeType: 'COMMISSION',
            income: text(-item.commission),
            asset: item.asset,
            time: item.time,
            tranId: item.id,
          }))
        const wantsFunding = params.incomeType === undefined || params.incomeType === 'FUNDING_FEE'
        const funding: {
          symbol: string
          incomeType: 'FUNDING_FEE'
          income: string
          asset: string
          time: number
          tranId: number
        }[] = []
        if (wantsFunding) {
          for (const item of fundingIncomes) {
            if (item.time < start || item.time > end) continue
            if (item.hiddenCalls > 0) {
              item.hiddenCalls -= 1
              continue
            }
            funding.push({
              symbol: item.symbol,
              incomeType: item.incomeType,
              income: item.income,
              asset: item.asset,
              time: item.time,
              tranId: item.tranId,
            })
          }
        }
        const rows =
          params.incomeType === 'FUNDING_FEE'
            ? funding
            : params.incomeType === 'COMMISSION'
              ? commissions
              : [...commissions, ...funding].sort((a, b) => a.time - b.time)
        return rows.slice(0, limit)
      }
      case 'GET /api/v3/order':
      case 'GET /fapi/v1/order': {
        const order = findOrder(product, params)
        if (!order) throw new Refuse(-2013, 'Order does not exist.')
        return orderBody(order)
      }
      case 'POST /api/v3/order':
      case 'POST /fapi/v1/order':
        return orderBody(placeOrder(product, params))
      case 'PUT /fapi/v1/order': {
        const order = findOrder('perp', params)
        if (!order || !live(order)) throw new Refuse(-2013, 'Order does not exist.')
        if (order.type !== 'LIMIT') throw new Refuse(-4300, 'Only limit order is supported.')
        order.qty = number(params.quantity)
        order.price = number(params.price)
        order.updateTime = Date.now()
        report(order, 'AMENDMENT')
        return orderBody(order)
      }
      case 'DELETE /api/v3/order':
      case 'DELETE /fapi/v1/order':
        return orderBody(cancelOrder(product, params))
      case 'POST /api/v3/order/cancelReplace': {
        let canceled: Order
        try {
          canceled = cancelOrder('spot', params, 'cancelOrigClientOrderId')
        } catch (error) {
          throw new Refuse(-2022, `Order cancel-replace failed. ${(error as Error).message}`)
        }
        try {
          return {
            cancelResult: 'SUCCESS',
            newOrderResult: 'SUCCESS',
            cancelResponse: orderBody(canceled),
            newOrderResponse: orderBody(placeOrder('spot', params)),
          }
        } catch (error) {
          throw new Refuse(-2021, `Order cancel-replace partially failed. ${(error as Error).message}`, 409)
        }
      }
      case 'POST /fapi/v1/algoOrder':
        return algoBody(placeAlgo(params))
      case 'GET /fapi/v1/algoOrder': {
        const algo = findAlgo(params)
        if (!algo || forgotten(algo)) throw new Refuse(-2013, 'Order does not exist.')
        return algoBody(algo)
      }
      case 'DELETE /fapi/v1/algoOrder': {
        const algo = findAlgo(params)
        if (algo?.status !== 'NEW') throw new Refuse(-2011, 'Unknown order sent.')
        setAlgo(algo, 'CANCELED')
        return { algoId: algo.algoId, clientAlgoId: algo.clientAlgoId, code: '200', msg: 'success' }
      }
      default:
        throw new Refuse(-1, `fake: no handler for ${route}`, 404)
    }
  }

  return {
    key,
    orders,
    algos,
    fills,
    positions,
    spot,
    settings,
    handle,
    onPrice,
    /** 在别处（币安自己的界面上）做的事。 */
    place: placeOrder,
    cancel: (product: Product, clientId: string) => {
      const order = orders.findLast((item) => item.clientId === clientId)
      return cancelOrder(product, { symbol: order?.symbol, origClientOrderId: clientId })
    },
    cancelAlgo: (clientAlgoId: string) => handle('DELETE', '/fapi/v1/algoOrder', { clientAlgoId }),
    /** 给一张挂着的单成交一部分。 */
    fill(clientId: string, qty: number) {
      const order = orders.findLast((item) => item.clientId === clientId)
      if (!order) throw new Error(`no order ${clientId}`)
      fillOrder(order, qty, order.price || priceOf(order.symbol), true)
    },
    /** 当作这么多天以前下的。 */
    age(days: number) {
      for (const row of [...orders, ...algos]) row.time -= days * 86_400_000
    },
    /** 结算一笔资金费：写入 /fapi/v1/income，按需推送 ACCOUNT_UPDATE(FUNDING_FEE)；hideForCalls 可模拟 REST 延迟可见。 */
    settleFunding(input: {
      symbol: string
      income: string
      asset?: string
      time?: number
      tranId?: number
      push?: boolean
      hideForCalls?: number
    }) {
      const row = {
        symbol: input.symbol,
        incomeType: 'FUNDING_FEE' as const,
        income: input.income,
        asset: input.asset ?? 'USDT',
        time: input.time ?? Date.now(),
        tranId: input.tranId ?? nextId(),
      }
      fundingIncomes.push({ ...row, hiddenCalls: input.hideForCalls ?? 0 })
      wallet.usdt += Number(row.income)
      if (input.push !== false)
        send('perp', { e: 'ACCOUNT_UPDATE', E: row.time, T: row.time, a: { m: 'FUNDING_FEE', B: [], P: [] } })
      return row
    },
    /** 记一笔现货充值（/sapi/v1/capital/deposit/hisrec）；可分开设置 insertTime 与 completeTime；push=true 时推现货 balanceUpdate。 */
    addDeposit(input: {
      id?: string
      coin?: string
      amount: string
      status?: number
      time?: number
      insertTime?: number
      completeTime?: number
      walletType?: number
      push?: boolean
      hideForCalls?: number
    }) {
      const status = input.status ?? 1
      const insertTime = input.insertTime ?? input.time ?? Date.now()
      const completed = status === 1 || status === 6
      const completeTime = input.completeTime ?? (completed ? (input.time ?? insertTime) : 0)
      const row = {
        id: input.id ?? String(nextId()),
        coin: input.coin ?? 'USDT',
        amount: input.amount,
        status,
        insertTime,
        completeTime,
        walletType: input.walletType ?? 0,
      }
      deposits.push({ ...row, hiddenCalls: input.hideForCalls ?? 0 })
      if (completed && row.walletType === 0) coin(row.coin).free += Number(row.amount)
      const pushAt = completeTime || insertTime
      if (input.push) send('spot', { e: 'balanceUpdate', E: pushAt, a: row.coin, d: row.amount, T: pushAt })
      return row
    },
    /** 把一笔在途现货充值推进到到账完成（status=1）；按需推现货 balanceUpdate。 */
    completeDeposit(id: string, completeTime = Date.now(), push = true) {
      const item = deposits.find((entry) => entry.id === id)
      if (!item) throw new Error(`no deposit ${id}`)
      const wasDone = item.status === 1 || item.status === 6
      item.status = 1
      item.completeTime = completeTime
      if (!wasDone && item.walletType === 0) coin(item.coin).free += Number(item.amount)
      if (push) send('spot', { e: 'balanceUpdate', E: completeTime, a: item.coin, d: item.amount, T: completeTime })
      return item
    },
    /** 记一笔现货提现（/sapi/v1/capital/withdraw/history）；可分开设置 applyTime 与 completeTime；push=true 时推现货 balanceUpdate。 */
    addWithdraw(input: {
      id?: string
      coin?: string
      amount: string
      transactionFee?: string
      status?: number
      time?: number
      applyTime?: number
      completeTime?: number
      walletType?: number
      push?: boolean
      hideForCalls?: number
    }) {
      const status = input.status ?? 6
      const applyMs = Math.floor((input.applyTime ?? input.time ?? Date.now()) / 1000) * 1000
      const completeMs =
        input.completeTime !== undefined
          ? Math.floor(input.completeTime / 1000) * 1000
          : status === 6
            ? Math.floor((input.time ?? applyMs) / 1000) * 1000
            : 0
      const row = {
        id: input.id ?? String(nextId()),
        coin: input.coin ?? 'USDT',
        amount: input.amount,
        transactionFee: input.transactionFee ?? '1',
        status,
        applyTime: utcString(applyMs),
        completeTime: completeMs > 0 ? utcString(completeMs) : '',
        walletType: input.walletType ?? 0,
      }
      withdrawals.push({ ...row, time: applyMs, hiddenCalls: input.hideForCalls ?? 0 })
      if (row.status === 6 && row.walletType === 0) coin(row.coin).free -= Number(row.amount)
      const pushAt = completeMs || applyMs
      if (input.push) send('spot', { e: 'balanceUpdate', E: pushAt, a: row.coin, d: `-${row.amount}`, T: pushAt })
      return row
    },
    /** 更新一笔现货提现的状态（例如 4 → 6 完成、或 4 → 1 取消 / 5 失败）；按需推现货 balanceUpdate。 */
    updateWithdraw(id: string, status: number, completeTime?: number, push = false) {
      const item = withdrawals.find((entry) => entry.id === id)
      if (!item) throw new Error(`no withdraw ${id}`)
      const wasDone = item.status === 6
      item.status = status
      const completeMs =
        completeTime !== undefined
          ? Math.floor(completeTime / 1000) * 1000
          : status === 6
            ? Math.floor(Date.now() / 1000) * 1000
            : 0
      if (completeMs > 0) item.completeTime = utcString(completeMs)
      if (!wasDone && status === 6 && item.walletType === 0) coin(item.coin).free -= Number(item.amount)
      if (push) {
        const pushAt = completeMs || Date.now()
        send('spot', { e: 'balanceUpdate', E: pushAt, a: item.coin, d: `-${item.amount}`, T: pushAt })
      }
      return item
    },
    /** 记一笔万向划转（/sapi/v1/asset/transfer）；push='spot' 推 balanceUpdate，push='perp' 推 ACCOUNT_UPDATE。 */
    addTransfer(input: {
      tranId?: number
      type: string
      asset?: string
      amount: string
      status?: string
      time?: number
      push?: false | 'spot' | 'perp'
      hideForCalls?: number
    }) {
      const ts = input.time ?? Date.now()
      const row = {
        tranId: input.tranId ?? nextId(),
        type: input.type,
        asset: input.asset ?? 'USDT',
        amount: input.amount,
        status: input.status ?? 'CONFIRMED',
        timestamp: ts,
      }
      universalTransfers.push({ ...row, hiddenCalls: input.hideForCalls ?? 0 })
      if (input.push === 'spot') send('spot', { e: 'balanceUpdate', E: ts, a: row.asset, d: row.amount, T: ts })
      else if (input.push === 'perp') {
        const reason = input.type.endsWith('_UMFUTURE') ? 'DEPOSIT' : 'WITHDRAW'
        send('perp', { e: 'ACCOUNT_UPDATE', E: ts, T: ts, a: { m: reason, B: [], P: [] } })
      }
      return row
    },
    /** 推送悄悄丢掉（连接还在）。 */
    mute: (on: boolean) => void (muted = on),
    dropStreams() {
      for (const socket of [...spotSockets.keys(), ...perpSockets]) socket.terminate()
    },
    streams: () => ({ spot: spotSockets.size, perp: perpSockets.size }),
    // ---- 服务器那边用 ----
    newListenKey: () => (listenKey = randomUUID()),
    listens: (value: string) => value === listenKey,
    addSpot: (socket: WebSocket) => {
      spotSockets.set(socket, spotSockets.size)
      socket.on('close', () => spotSockets.delete(socket))
    },
    addPerp: (socket: WebSocket) => {
      perpSockets.add(socket)
      socket.on('close', () => perpSockets.delete(socket))
    },
  }
}

/** 它当模拟交易用。 */
const RULES = BINANCE_RULES.demo

export async function startFakeBinanceAccounts(options: { port?: number; keys?: readonly FakeKey[] } = {}) {
  const prices = new Map([
    ['BTCUSDT', 60_000],
    ['ETHUSDT', 3000],
  ])
  let id = 1000
  const nextId = () => (id += 1)
  const accounts = (options.keys ?? FAKE_BINANCE_KEYS).map((key, index) => createAccount(index, key, prices, nextId))
  const writes: Write[] = []
  const requests: Write[] = []
  /** 下一次命中的请求照这个办：lose 是做了但不回话，refuse 是没做、也不回话，hold 是压着，release() 以后才办。 */
  type Fault = 'lose' | 'refuse' | 'hold'
  const faults: { method: string; path: string; kind: Fault }[] = []
  const held: (() => void)[] = []

  const bases = [...BASES]
  const symbolsOf = (product: Product) =>
    bases.map((base) => ({
      symbol: `${base}USDT`,
      baseAsset: base,
      quoteAsset: 'USDT',
      status: 'TRADING',
      contractType: 'PERPETUAL',
      isSpotTradingAllowed: true,
      filters: [
        { filterType: 'PRICE_FILTER', tickSize: '0.1' },
        { filterType: 'LOT_SIZE', stepSize: '0.001', minQty: '0.001', maxQty: '1000' },
        { filterType: 'MARKET_LOT_SIZE', stepSize: product === 'spot' ? '0' : '0.001', minQty: '0', maxQty: '100' },
        product === 'spot'
          ? { filterType: 'NOTIONAL', minNotional: '5' }
          : { filterType: 'MIN_NOTIONAL', notional: '50' },
      ],
    }))

  const meter = createRateMeter(RULES)
  /** 因为超限被拒的：池的名字，按先后。 */
  const limited: string[] = []

  function answer(request: IncomingMessage, response: ServerResponse) {
    const url = new URL(request.url ?? '/', 'http://127.0.0.1')
    const path = url.pathname.replace(/^\/(spot|perp)(?=\/)/, '')
    // 本机别的程序扫端口会来问根路径，不是我们的请求
    if (!/^\/[fs]?api\//.test(path)) return void response.writeHead(404).end()
    // 真规则：超了照真的币安一样拒绝；表里没有的接口直接报错，逼着先去查官方文档
    const user = String(request.headers['x-mbx-apikey'] ?? '')
    const verdict = meter.spend(`${request.method} ${path}`, { user })
    const product = path.startsWith('/fapi/') ? 'perp' : 'spot'
    const reply = (status: number, body: unknown, headers: Record<string, string> = {}) => {
      response.writeHead(status, {
        'content-type': 'application/json',
        'x-mbx-used-weight-1m': String(meter.used(product, { user })),
        ...headers,
      })
      response.end(JSON.stringify(body))
    }
    if (!verdict.ok) {
      limited.push(verdict.pool)
      // 下单次数用完是 -1015，权重用完是 -1003
      const code = verdict.pool.includes('Orders') ? -1015 : -1003
      return reply(
        429,
        { code, msg: 'Too many requests.' },
        { 'retry-after': String(Math.ceil(verdict.waitMs / 1000)) },
      )
    }
    const infoOf = (name: 'spot' | 'perp') => ({
      symbols: symbolsOf(name),
      rateLimits: [
        { rateLimitType: 'REQUEST_WEIGHT', interval: 'MINUTE', intervalNum: 1, limit: RULES.pools[name]!.limit },
      ],
    })
    if (path === '/api/v3/exchangeInfo') return reply(200, infoOf('spot'))
    if (path === '/fapi/v1/exchangeInfo') return reply(200, infoOf('perp'))
    const account = accounts.find((item) => item.key.apiKey === request.headers['x-mbx-apikey'])
    if (!account) return reply(401, { code: -2015, msg: 'Invalid API-key, IP, or permissions for action.' })
    const query = url.search.slice(1)
    const cut = query.lastIndexOf('&signature=')
    const signature = createHmac('sha256', account.key.apiSecret).update(query.slice(0, cut)).digest('hex')
    if (cut < 0 || query.slice(cut + 11) !== signature)
      return reply(400, { code: -1022, msg: 'Signature for this request is not valid.' })
    const params: Params = Object.fromEntries(new URLSearchParams(query.slice(0, cut)))
    const method = request.method ?? 'GET'
    const entry: Write = { account: accounts.indexOf(account), method, path, params }
    requests.push(entry)
    if (path === '/api/v3/ticker/price')
      return reply(
        200,
        [...prices].map(([symbol, price]) => ({ symbol, price: text(price) })),
      )
    if (path === '/fapi/v1/listenKey') {
      if (!account.settings.perpAllowed) return reply(401, { code: -2015, msg: 'Invalid API-key.' })
      return reply(200, method === 'POST' ? { listenKey: account.newListenKey() } : {})
    }
    if (method !== 'GET') writes.push(entry)
    const at = faults.findIndex((item) => item.method === method && item.path === path)
    const fault = at < 0 ? null : faults.splice(at, 1)[0]!.kind
    const run = () => {
      try {
        const body = fault === 'refuse' ? null : account.handle(method, path, params)
        if (fault === 'lose' || fault === 'refuse') return void request.socket.destroy()
        reply(200, body)
      } catch (error) {
        if (!(error instanceof Refuse)) return reply(500, { code: -1000, msg: String(error) })
        reply(error.status, { code: error.code, msg: error.message })
      }
    }
    if (fault === 'hold') held.push(run)
    else run()
  }

  const server = createServer(answer)
  const sockets = new WebSocketServer({ noServer: true })
  let refusing = false
  server.on('upgrade', (request: IncomingMessage, socket: Socket, head: Buffer) => {
    const path = new URL(request.url ?? '/', 'http://127.0.0.1').pathname
    const key = /^\/private\/ws\/(.+)$/.exec(path)?.[1]
    if (refusing || (path !== '/ws-api' && !key)) return void socket.end('HTTP/1.1 503 X\r\nContent-Length: 0\r\n\r\n')
    sockets.handleUpgrade(request, socket, head, (ws) => {
      // 失效的 listenKey 也连得上，只是什么都不推（真币安也这样）
      if (key) return accounts.find((item) => item.listens(key))?.addPerp(ws)
      ws.on('message', (data) => {
        const message = JSON.parse((data as Buffer).toString('utf8')) as { id: number; method: string; params: Params }
        const { apiKey, timestamp, signature } = message.params
        const account = accounts.find((item) => item.key.apiKey === apiKey)
        const good =
          account &&
          createHmac('sha256', account.key.apiSecret)
            .update(`apiKey=${apiKey}&timestamp=${timestamp}`)
            .digest('hex') === signature
        if (message.method !== 'userDataStream.subscribe.signature' || !good)
          return ws.send(
            JSON.stringify({ id: message.id, status: 401, error: { code: -2015, msg: 'Invalid API-key.' } }),
          )
        account.addSpot(ws)
        ws.send(JSON.stringify({ id: message.id, status: 200, result: { subscriptionId: 0 } }))
      })
    })
  })
  // 真币安现货每 20 秒发一次 ping（web-socket-api.md），没有它，客户端的看门狗会当连接死了
  const heartbeat = setInterval(() => {
    for (const client of sockets.clients) client.ping()
  }, 20_000)
  heartbeat.unref()
  await listenFake(server, options.port ?? 0)
  const base = `127.0.0.1:${(server.address() as AddressInfo).port}`
  const endpoints: AccountEndpoints = {
    spot: `http://${base}/spot`,
    perp: `http://${base}/perp`,
    spotWs: `ws://${base}/ws-api`,
    perpWs: `ws://${base}/private`,
  }
  return {
    endpoints,
    accounts,
    /** 收到的写请求（下单、改单、撤单）。 */
    writes,
    requests,
    limited,
    fault: (method: string, path: string, kind: Fault) => void faults.push({ method, path, kind }),
    /** 压着几个请求没办。 */
    held: () => held.length,
    release() {
      for (const run of held.splice(0)) run()
    },
    refuseStreams: (on: boolean) => void (refusing = on),
    /** 多上一个币，每个账户都拿着一个。 */
    list(base: string) {
      bases.push(base)
      prices.set(`${base}USDT`, 1)
      for (const account of accounts) account.spot.set(base, { free: 1, locked: 0 })
    },
    setPrice(symbol: string, price: number) {
      prices.set(symbol, price)
      for (const account of accounts) account.onPrice(symbol)
    },
    async close() {
      clearInterval(heartbeat)
      for (const client of sockets.clients) client.terminate()
      sockets.close()
      server.closeAllConnections()
      await new Promise<void>((resolve) => server.close(() => resolve()))
    },
  }
}
