// SPDX-License-Identifier: AGPL-3.0-only
/* oxlint-disable katana-i18n/no-cjk-literal -- 本机检查命令，字只给跑命令的人看 */
// 算法单在真的 OKX 模拟盘上走一遍：下单、看成交、停止、平掉自己开的仓，最后问 OKX 有没有留下东西。
// 用法：环境变量 OKX_API_KEY、OKX_API_SECRET、OKX_API_PASSPHRASE 是模拟盘密钥，再 pnpm check:okx-demo。
// 只连模拟盘（env: 'demo'，请求都带 x-simulated-trading），真盘密钥会被 OKX 拒绝。品种上已有仓位或挂单就不跑，不碰别人的单。
import type { Account, Order, Trade } from '@katanaview/ledger'
import type { LedgerWatchItem } from '@katanaview/market/wire/trading'
import { MAIN_PRINCIPAL } from '../access.ts'
import { createOkxPrivateRest } from '../exchanges/okx/account/rest.ts'
import { createLiveSources } from '../exchanges/okx/live.ts'
import { createTrading } from '../trading/ops.ts'
import { createMemoryVault } from './memory-vault.ts'

const env = (name: string) => process.env[name] || fail(`没有环境变量 ${name}`)
const fail = (why: string): never => {
  throw new Error(why)
}
const credentials = {
  apiKey: env('OKX_API_KEY'),
  apiSecret: env('OKX_API_SECRET'),
  passphrase: env('OKX_API_PASSPHRASE'),
}
const BASE = process.env.OKX_DEMO_BASE ?? 'BNB'
const INSTRUMENT = `${BASE}USDT-PERP.OKX`
const LOT = Number(process.env.OKX_DEMO_LOT ?? '0.01')
const size = (lots: number) => String(Number((LOT * lots).toFixed(8)))
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
const until = async <T>(read: () => T | false | null | undefined, what: string, ms = 30_000): Promise<T> => {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(100)) {
    const value = read()
    if (value) return value
  }
  return fail(`等不到：${what}`)
}

const live = createLiveSources({
  account: {},
  vault: createMemoryVault(),
  trading: (scope, venues) => createTrading({ scope, path: ':memory:', replayVenues: ['okx'], venues }),
})
// 对账用：直接问 OKX，不经过台账
const okx = createOkxPrivateRest({ credentials, env: 'demo' })
const INST = `${BASE}-USDT-SWAP`
const abort = new AbortController()
const trading = live.hub.scope(MAIN_PRINCIPAL)!.trading!
const accounts = new Map<string, Account>()
const orders = new Map<string, Order>()
const trades = new Map<string, Trade>()
const call = { role: 'ui' as const, signal: abort.signal, fail: () => {} }
let calls = 0
const send = (op: string, params: Record<string, unknown>) =>
  trading.host.request(op as never, { cid: `demo-${process.pid}-${(calls += 1)}`, ...params }, call) as Promise<{
    ok: boolean
    id?: string
    code?: string
    message?: unknown
  }>

const mine = new Set<string>()
const results: string[] = []
let account = ''
const of = (id: string) => orders.get(id)
const net = () =>
  [...trades.values()]
    .filter((trade) => trade.accountId === account && trade.instrument === INSTRUMENT)
    .reduce((sum, trade) => sum + (trade.side === 'buy' ? 1 : -1) * Number(trade.qty), 0)
const same = (a: number, b: number) => Math.abs(a - b) < 1e-9
let ctVal = 0
let before = 0
/** OKX 上真有的仓位（币）。 */
const held = async () =>
  (await okx.positions()).filter((row) => row.instId === INST).reduce((sum, row) => sum + Number(row.pos) * ctVal, 0)
/** 父单报的成交要等于 OKX 上它全部子单的成交，台账的仓位要等于 OKX 的仓位。 */
async function reconcile(id: string) {
  const parent = of(id)!.exchangeOrderId
  let why = ''
  for (const end = Date.now() + 10_000; Date.now() < end; await sleep(500)) {
    const rows = [...(await okx.recentOrders('SWAP')), ...(await okx.pendingOrders())]
    const real = rows
      .filter((row) => row.algoId === parent || row.ordId === parent)
      .reduce((sum, row) => sum + Number(row.accFillSz) * ctVal, 0)
    const position = await held()
    const booked = Number(of(id)!.filledQty)
    why = [
      same(real, booked) ? '' : `父单报 ${booked}，OKX 实际 ${Number(real.toFixed(8))}`,
      same(position, net() - before)
        ? ''
        : `台账仓位 ${Number((net() - before).toFixed(8))}，OKX 实际 ${Number(position.toFixed(8))}`,
    ]
      .filter(Boolean)
      .join('；')
    if (!why) return
  }
  fail(`跟 OKX 对不上：${why}。${line(id)}`)
}

async function place(request: Record<string, unknown>) {
  const result = await send('order.place', {
    request: { account, instrument: INSTRUMENT, side: 'buy', ...request },
  })
  if (!result.ok) return fail(`下单被拒：${JSON.stringify(result.message ?? result.code)}`)
  mine.add(result.id!)
  return result.id!
}
async function stop(id: string) {
  if (['filled', 'canceled', 'rejected'].includes(of(id)?.state ?? '')) return
  await send('order.cancel', { order: id })
  await until(() => ['filled', 'canceled'].includes(of(id)?.state ?? ''), `停止 ${id} 有回报`)
}
const line = (id: string) => {
  const order = of(id)!
  return `状态 ${order.state}，已成 ${order.filledQty} / ${order.qty}，均价 ${order.avgPrice ?? '—'}，子单 ${[...orders.values()].filter((item) => item.parentId === order.id).length}，交易所单号 ${order.exchangeOrderId ?? '—'}`
}
async function step(name: string, run: () => Promise<string>) {
  const started = Date.now()
  try {
    results.push(`通过  ${name}：${await run()}（${Math.round((Date.now() - started) / 1000)} 秒）`)
  } catch (error) {
    results.push(`没过  ${name}：${(error as Error).message}`)
    process.exitCode = 1
  }
  console.log(results.at(-1))
}

try {
  await trading.ready
  trading.host.stream('ledger.watch', {}, {
    ...call,
    data: (body: unknown) => {
      const tables: Record<string, Map<string, unknown>> = { accounts, orders, trades }
      for (const item of body as LedgerWatchItem[]) {
        if (item.type === 'reset') for (const map of Object.values(tables)) map.clear()
        if (item.type === 'record') tables[item.kind]?.set((item.record as { id: string }).id, item.record)
      }
    },
  } as never)
  await live.account!.configure('demo', { provider: 'okx', env: 'demo', credentials })
  live.account!.connect('demo')
  account = (await until(() => [...accounts.values()].find((item) => item.venue?.link === 'connected'), '账户连上')).id
  await sleep(3000)
  const busy = [...orders.values()].some(
    (order) => order.instrument === INSTRUMENT && ['working', 'partial'].includes(order.state),
  )
  const spec = (await (
    await fetch(`https://www.okx.com/api/v5/public/instruments?instType=SWAP&instId=${INST}`, {
      headers: { 'x-simulated-trading': '1' },
    })
  ).json()) as { data: { ctVal: string }[] }
  ctVal = Number(spec.data[0]!.ctVal)
  before = net()
  if (busy || (await held()) !== 0) fail(`${INSTRUMENT} 上已经有仓位或挂单，换个品种（OKX_DEMO_BASE）`)
  const quote = async () => {
    const body = (await (
      await fetch(`https://www.okx.com/api/v5/market/ticker?instId=${BASE}-USDT-SWAP`, {
        headers: { 'x-simulated-trading': '1' },
      })
    ).json()) as { data: { bidPx: string; askPx: string }[] }
    return { bid: Number(body.data[0]!.bidPx), ask: Number(body.data[0]!.askPx) }
  }
  const limit = async (rate: number) => (await quote()).ask * rate

  await step('TWAP：跑到一半停止', async () => {
    const pxLimit = (await limit(1.02)).toFixed(1)
    const id = await place({
      type: 'limit',
      price: pxLimit,
      qty: size(20),
      slice: { kind: 'twap', szLimit: size(2), pxLimit, timeInterval: '5', pxVar: '0.001' },
    })
    await until(() => Number(of(id)?.filledQty) > 0, '第一笔子单成交', 60_000)
    await stop(id)
    if (of(id)!.state !== 'canceled') fail(`停止后应是已撤：${line(id)}`)
    await reconcile(id)
    return line(id)
  })
  await step('冰山：跑到一半停止', async () => {
    const pxLimit = (await limit(1.02)).toFixed(1)
    const id = await place({
      type: 'limit',
      price: pxLimit,
      qty: size(20),
      slice: { kind: 'smart_iceberg', szLimit: size(2), lmtOrderNumber: '2', aggressiveness: 'radical', pxLimit },
    })
    await until(() => Number(of(id)?.filledQty) > 0, '第一笔子单成交', 60_000)
    await stop(id)
    await reconcile(id)
    return line(id)
  })
  await step('追单：挂住后停止', async () => {
    const id = await place({
      type: 'limit',
      price: (await limit(1)).toFixed(1),
      qty: size(2),
      slice: { kind: 'chase', chaseType: 'distance', chaseVal: '1' },
    })
    await until(() => of(id)?.exchangeOrderId, '交易所给了单号')
    await sleep(3000)
    await stop(id)
    await reconcile(id)
    return line(id)
  })
  await step('回撤单：跟价挂住后停止', async () => {
    const id = await place({
      type: 'limit',
      price: ((await quote()).bid * 0.99).toFixed(1),
      qty: size(2),
      slice: { kind: 'pullback', offsetMode: 'percent', offset: '1' },
    })
    await until(() => of(id)?.exchangeOrderId, '交易所给了单号')
    await sleep(5000)
    await stop(id)
    await reconcile(id)
    return line(id)
  })
  await step('用追单平掉刚才开的仓', async () => {
    const left = await held()
    if (!(left > 0)) return fail('前面没有开出仓位')
    const id = await place({
      side: 'sell',
      type: 'limit',
      price: (await quote()).ask.toFixed(1),
      qty: String(Number(left.toFixed(8))),
      reduceOnly: true,
      slice: { kind: 'close_chase', offsetMode: 'ticks', offset: '0' },
    })
    await until(() => of(id)?.state === 'filled', '追单平仓成交', 90_000)
    await reconcile(id)
    return line(id)
  })
} catch (error) {
  console.log(`没跑完：${(error as Error).stack}`)
  process.exitCode = 1
} finally {
  // 只收自己的：先停自己下的单，再平自己开的仓
  for (const id of mine) await stop(id).catch((error: Error) => console.log(error.message))
  const left = mine.size > 0 ? await held() : 0
  if (left !== 0)
    await place({
      side: left > 0 ? 'sell' : 'buy',
      type: 'market',
      qty: String(Number(Math.abs(left).toFixed(8))),
      reduceOnly: true,
    })
      .then((id) => until(() => of(id)?.state === 'filled', '收尾平仓成交'))
      .catch((error: Error) => console.log(`收尾平仓：${error.message}`))
  const rest = mine.size > 0 ? await held() : 0
  console.log(`收尾：OKX 上 ${INST} 剩余仓位 ${Number(rest.toFixed(8))}`)
  if (rest !== 0) process.exitCode = 1
  abort.abort()
  live.close()
  setTimeout(() => process.exit(), 500)
}
