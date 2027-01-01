// SPDX-License-Identifier: AGPL-3.0-only
/* oxlint-disable katana-i18n/no-cjk-literal -- 测试夹具里的报错文字，只有跑测试的人看 */
// 币安模拟盘下单测试共用的一套装配：假币安账户 → 多账户管理器 → 场所（只被网关建）→ 网关 → 台账。
import type { Account, Cashflow, Order, Trade } from '@katanaview/ledger'
import type { Quote24h } from '@katanaview/market/instruments'
import type { LedgerWatchItem } from '@katanaview/market/wire/trading'
import { createBinanceAccounts, type BinanceAccounts } from '../exchanges/binance/account/index.ts'
import { binanceAdapter } from '../exchanges/binance/index.ts'
import { createScope, systemClock } from '../sources.ts'
import { createTrading, type Trading } from '../trading/ops.ts'
import { startFakeBinanceAccounts, type FakeBinanceAccounts, type FakeKey } from './fake-binance-account.ts'
import { createRetryClock } from './manual-clock.ts'
import { createMemoryVault } from './memory-vault.ts'
import { until } from './okx-rig.ts'

export const PERP = 'BTCUSDT-PERP.BINANCE'
export const SPOT = 'BTCUSDT.BINANCE'

const TUNING = {
  backoff: { baseMs: 20, maxMs: 40 },
  idleMs: 60_000,
  perpIdleMs: 60_000,
  stableMs: 1000,
  retryMs: 20,
}

let open: { fake: FakeBinanceAccounts; accounts: BinanceAccounts; trading: Trading; abort: AbortController } | null =
  null

export async function stop() {
  open?.abort.abort()
  open?.accounts.close()
  open?.trading.close()
  await open?.fake.close()
  open = null
}

export type Reply = { ok: boolean; id?: string; code?: string; message?: unknown }

export async function start(
  options: {
    connect?: number
    env?: 'demo' | 'live'
    setup?: (fake: FakeBinanceAccounts) => void
  } = {},
) {
  const env = options.env ?? 'demo'
  /** 账户这边的钟比真的快这么多毫秒。 */
  const clock = { ahead: 0 }
  const fake = await startFakeBinanceAccounts()
  options.setup?.(fake)
  const vault = createMemoryVault()
  const quotes = (refs: readonly string[], on: (quotes: ReadonlyMap<string, Quote24h>) => void) => {
    on(
      new Map(
        refs.map((ref) => [
          ref,
          { last: 60_000, changePercent: 0, quoteVolume: 0, markPrice: 60_000, markTime: Date.now() },
        ]),
      ),
    )
    return () => {}
  }
  const accounts = createBinanceAccounts({
    vault,
    quotes,
    endpoints: fake.endpoints,
    retryClock: createRetryClock(),
    tuning: TUNING,
    retryMs: () => 20,
    now: () => Date.now() + clock.ahead,
    log: () => {},
  })
  const trading = createTrading({
    // 网关认品种要看目录：行情连接器的 REST 也指着假币安（只有 exchangeInfo，推送不连）
    scope: createScope(
      [
        binanceAdapter({
          endpoints: {
            spot: { rest: fake.endpoints.spot, ws: fake.endpoints.spotWs },
            perp: {
              rest: fake.endpoints.perp,
              wsMarket: fake.endpoints.perpWs,
              wsPublic: fake.endpoints.perpWs,
            },
          },
          tuning: TUNING,
          account: accounts.manager,
        }),
      ],
      systemClock,
    ),
    path: ':memory:',
    replayVenues: ['binance'],
    venues: [accounts.venue],
  })
  await trading.ready
  accounts.attachLedger(trading.reports)
  const abort = new AbortController()
  open = { fake, accounts, trading, abort }
  const records = {
    accounts: new Map<string, Account>(),
    trades: new Map<string, Trade>(),
    orders: new Map<string, Order>(),
    cashflows: new Map<string, Cashflow>(),
  }
  const call = { role: 'ui' as const, signal: abort.signal, fail: () => {} }
  trading.host.stream('ledger.watch', {}, {
    ...call,
    data: (body: unknown) => {
      for (const item of body as LedgerWatchItem[]) {
        if (item.type === 'reset') for (const map of Object.values(records)) map.clear()
        if (item.type !== 'record') continue
        const map = (records as Record<string, Map<string, unknown>>)[item.kind]
        const record = item.record as { id: string; deletedAt?: number | null }
        if (record.deletedAt) map?.delete(record.id)
        else map?.set(record.id, item.record)
      }
    },
  } as never)

  const accountOf = (index: number) =>
    [...records.accounts.values()].find(
      (item) => item.external?.ref === `binance:${fake.accounts[index]!.settings.uid}:${env}`,
    )
  const connect = async (index: number) => {
    const { apiKey, apiSecret }: FakeKey = fake.accounts[index]!.key
    const id = `b${index}`
    const saved = await accounts.admin.put(id, { provider: 'binance', env, apiKey, apiSecret })
    if (saved.status !== 200) throw new Error(JSON.stringify(saved.body))
    accounts.admin.connect(id)
    await until(() => accountOf(index)?.venue?.link === 'connected', `第 ${index} 个账户进台账并标已连`)
  }
  for (let index = 0; index < (options.connect ?? 1); index += 1) await connect(index)
  // 规则是异步读的
  await until(() => accountOf(0) === undefined || fake.requests.length > 0, '读过账户')

  /** 被网关或场所拒了的：没等到委托时看这里。 */
  const refusals: Reply[] = []
  let n = 0
  const send = (op: string, params: Record<string, unknown>) =>
    trading.host.request(op as never, { cid: `cid-${(n += 1)}`, ...params }, call) as Promise<Reply>
  /** 规则、价格是异步读的，读到之前会被拒：等到能下。 */
  async function place(request: Record<string, unknown>, index = 0): Promise<Reply> {
    const once = () =>
      send('order.place', {
        request: {
          account: accountOf(index)!.id,
          instrument: PERP,
          side: 'buy',
          type: 'limit',
          qty: '0.01',
          ...request,
        },
      })
    for (let attempt = 0; attempt < 50; attempt += 1) {
      const result = await once()
      if (result.ok || result.code !== 'venue' || !JSON.stringify(result.message).includes('.trade.no')) {
        if (!result.ok) refusals.push(result)
        return result
      }
      await new Promise((resolve) => setTimeout(resolve, 40))
    }
    return once()
  }
  return {
    fake,
    clock,
    accounts,
    trading,
    records,
    connect,
    accountOf,
    send,
    place,
    refusals,
    orders: () => [...records.orders.values()],
    trades: () => [...records.trades.values()],
    cashflows: () => [...records.cashflows.values()].sort((a, b) => a.time - b.time),
    order: (id: string | undefined) => records.orders.get(id ?? ''),
  }
}
