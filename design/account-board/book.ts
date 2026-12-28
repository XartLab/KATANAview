// SPDX-License-Identifier: AGPL-3.0-only
// 白板模拟盘只用当前页的内存台账和独立网关。没有服务地址、实盘适配器或浏览器持久化。
// 撮合入口同 packages/execution/src/paper-gateway.test.ts，2026-12-22。
import { createGateway, type RawPrint, type GatewayResult } from '@katanaview/execution'
import { createFakeReplayPort } from '@katanaview/execution/testing'
import { createLedger, createMemoryPort, type Account, type TradeInput } from '@katanaview/ledger'
import { BTC_PERP, ETH_PERP, T0, trade, why } from '@katanaview/ledger/testing'
import { createStore } from '@tanstack/react-store'

const ETH = ETH_PERP.ref
const specs = [BTC_PERP, ETH_PERP]
export const boardPrices = new Map<string, number>([
  [BTC_PERP.ref, 96000],
  [ETH, 3420],
])
export type BoardBook = Awaited<ReturnType<typeof createBook>>

export function checkResult(result: GatewayResult) {
  if (!result.ok) throw new Error(why(result))
  return result.id
}

export async function createBook(mode: boolean | 'journey' = false) {
  const chartDemo = mode !== false
  const journey = mode === 'journey'
  const instruments = mode === true ? [BTC_PERP] : specs
  let serial = 0
  let clock = chartDemo ? Date.now() : T0
  const quote = createStore({ instrument: null as string | null, price: null as string | null })
  const supports = (ref: string) => instruments.some((spec) => spec.ref === ref)
  let watch: ((account: Account, instrument: string) => void) | undefined
  const now = () => clock
  const ledger = createLedger({ open: async () => createMemoryPort(), now, newId: () => 'demo-' + ++serial })
  await ledger.ready
  const memory = new Map<string, string>()
  const taps = new Map<string, (prints: RawPrint[]) => void>()
  const gateway = createGateway({
    ledger,
    storage: { getItem: (key) => memory.get(key) ?? null, setItem: (key, value) => void memory.set(key, value) },
    wallNow: now,
    riskPollMs: 0,
    replay: createFakeReplayPort().port,
    specFor: (ref) => instruments.find((spec) => spec.ref === ref) ?? null,
    // 首个挂单前也要把实际行情交给本地撮合。只订阅本页注入的逐笔，不连接任何外部场所。
    decorateVenue: (venue) => {
      if (chartDemo && venue.source === 'paper') watch = (account, instrument) => venue.watch(account, instrument)
      return venue
    },
    paper: {
      rules: {
        market: (ref) => (supports(ref) ? 'crypto' : null),
        sealed: () => null,
        ashare: () => {
          throw new Error('白板模拟盘只装配了两种永续合约')
        },
      },
      feed: {
        now,
        tape: (ref, emit) => {
          taps.set(ref, emit)
          return () => {
            taps.delete(ref)
          }
        },
      },
    },
  })
  // 图表和连续交易只由外部逐笔推进。按各自合约判断变价，轮流收到两个相同价格也要通知。
  function print(instrument: string, price: number, amount: number) {
    if (
      chartDemo &&
      (!supports(instrument) || !Number.isFinite(price) || price <= 0 || !Number.isFinite(amount) || amount <= 0)
    )
      return
    clock = chartDemo ? Math.max(Date.now(), clock + 1) : clock + 1
    const previous = chartDemo ? gateway.quote(accounts[0].id, instrument) : null
    taps.get(instrument)?.([
      { id: 'print-' + ++serial, time: clock, price, amount, side: 'unknown', bid: price, ask: price },
    ])
    if (chartDemo) {
      const last = gateway.quote(accounts[0].id, instrument)
      if (last !== previous) quote.setState(() => ({ instrument, price: last }))
    }
  }
  const accounts: { id: string; name: string }[] = []
  const history: { account: string; fill: TradeInput }[] = []
  const pending: { account: string; fill: TradeInput }[] = []
  function seed(name: string, amount: string, fills: TradeInput[], working: TradeInput[]) {
    const id = checkResult(gateway.openPaperAccount({ name, market: 'crypto', initialCash: amount }))
    if (!id) throw new Error('未生成白板模拟账户')
    accounts.push({ id, name })
    for (const fill of fills) history.push({ account: id, fill })
    for (const fill of working) pending.push({ account: id, fill })
  }
  const book = () => ({
    ledger,
    gateway,
    print,
    accounts,
    selected: createStore({ id: accounts[0].id }),
    quote,
    journey,
    supports,
  })
  if (chartDemo) {
    seed('SIM-A', '75000', [], [])
    const account = (ledger.queryAll({ kind: 'accounts' }) as Account[]).find((row) => row.id === accounts[0].id)
    if (!account || !watch) throw new Error('白板模拟盘未能订阅图表行情')
    for (const spec of instruments) watch(account, spec.ref)
    return book()
  }
  seed(
    'SIM-A',
    '75000',
    [
      // 复盘按空仓到空仓配对。各账户先走完五笔有盈有亏的交易，再开当前持仓。
      trade(4, 'buy', '0.10', '93750.2'),
      trade(14, 'sell', '0.10', '94050.2'),
      trade(18, 'sell', '2', '3431.56', { instrument: ETH }),
      trade(27, 'buy', '2', '3439.06', { instrument: ETH }),
      trade(32, 'sell', '0.05', '94060.8'),
      trade(46, 'buy', '0.05', '93848.8'),
      trade(51, 'sell', '2', '3435.08', { instrument: ETH }),
      trade(62, 'buy', '2', '3446.58', { instrument: ETH }),
      trade(67, 'buy', '0.04', '93950.5'),
      trade(78, 'sell', '0.04', '94025.5'),
      trade(90, 'buy', '0.30', '94120.5'),
      trade(134, 'buy', '4', '3453.18', { instrument: ETH }),
      trade(196, 'buy', '0.12', '95241.2'),
      trade(281, 'sell', '1', '3422.38', { instrument: ETH }),
      trade(355, 'sell', '0.10', '96200.5'),
    ],
    [trade(375, 'sell', '0.12', '97800.0'), trade(387, 'buy', '1.5', '3378.50', { instrument: ETH })],
  )
  seed(
    'SIM-B',
    '25000',
    [
      trade(95, 'buy', '0.05', '94150.1'),
      trade(105, 'sell', '0.05', '94010.1'),
      trade(108, 'buy', '1', '3441.23', { instrument: ETH }),
      trade(121, 'sell', '1', '3454.27', { instrument: ETH }),
      trade(135, 'sell', '2', '3453.30', { instrument: ETH }),
      trade(167, 'buy', '2', '3448.30', { instrument: ETH }),
      trade(180, 'buy', '0.08', '95199.8'),
      trade(192, 'sell', '0.08', '95079.8'),
      trade(201, 'sell', '0.08', '95247.2'),
      trade(228, 'buy', '0.08', '95389.4'),
      trade(240, 'sell', '0.12', '95612.6'),
      trade(263, 'sell', '3', '3429.48', { instrument: ETH }),
      trade(311, 'buy', '0.04', '95930.6'),
      trade(337, 'sell', '1', '3422.17', { instrument: ETH }),
      trade(362, 'buy', '0.50', '3419.48', { instrument: ETH }),
    ],
    [trade(391, 'buy', '0.06', '95180.5'), trade(407, 'sell', '0.8', '3448.80', { instrument: ETH })],
  )
  for (const { account, fill } of history.sort((a, b) => a.fill.time - b.fill.time)) {
    clock = fill.time
    const { instrument, side, qty, price } = fill
    checkResult(gateway.place({ account, instrument, side, qty, type: 'market' }, 'ui'))
    print(instrument, Number(price), Number(qty))
  }
  for (const [instrument, price] of boardPrices) print(instrument, price, 1)
  for (const { account, fill } of pending) {
    const { instrument, side, qty, price } = fill
    clock = fill.time
    checkResult(gateway.place({ account, instrument, side, qty, type: 'limit', price }, 'ui'))
  }
  clock = T0 + 7 * 3600_000
  return book()
}
