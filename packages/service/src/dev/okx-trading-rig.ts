// SPDX-License-Identifier: AGPL-3.0-only
/* oxlint-disable katana-i18n/no-cjk-literal -- 测试夹具里的报错文字，只有跑测试的人看 */
// OKX 模拟盘下单测试共用的一套装配：假 OKX 进程 → 账户管理器 → OKX 场所（只被网关建）→ 网关 → 台账。
import type { Account, Intent, Order, Trade } from '@katanaview/ledger'
import type { LedgerWatchItem, TradingState, TradingWatchItem } from '@katanaview/market/wire/trading'
import { MAIN_PRINCIPAL } from '../access.ts'
import { FAKE_CREDENTIALS } from './fake-okx-account.ts'
import { startFakeOkx, type FakeOkx, type FakeOkxOptions } from './fake-okx.ts'
import { createRetryClock } from './manual-clock.ts'
import { createMemoryVault } from './memory-vault.ts'
import { until } from './okx-rig.ts'
import { createLiveSources, type LiveSources } from '../exchanges/okx/live.ts'
import { OKX_RULES } from '../exchanges/okx/rules.ts'
import { createTrading, type Trading } from '../trading/ops.ts'

export const BTC_PERP = 'BTCUSDT-PERP.OKX'
const demo = { provider: 'okx' as const, env: 'demo' as const, credentials: FAKE_CREDENTIALS }

let fake: FakeOkx | null = null
let live: LiveSources | null = null
let activeTrading: Trading | null = null
let abort: AbortController | null = null
let closedAt = 0

function closeService() {
  const hadLive = live !== null
  abort?.abort()
  activeTrading?.close()
  live?.close()
  abort = null
  activeTrading = null
  live = null
  if (hadLive) closedAt = performance.now()
}

/** 关掉这一次的假 OKX 与连接；每个用例之后调。 */
export async function stop() {
  closeService()
  closedAt = 0
  // 第一次连、断线重连都不许超过建连限速；接口超限的由各条测试自己看
  const over = fake?.limited.filter((pool) => pool === 'connects').length ?? 0
  await fake?.close()
  fake = null
  if (over > 0) throw new Error(`OKX refused ${over} connects over the limit`)
}

type StartOptions = {
  hedge?: boolean
  acctLv?: string
  sideLookupTimeoutMs?: number
  path?: string
} & Pick<FakeOkxOptions, 'demoInstruments'>

async function boot(
  okx: FakeOkx,
  options: StartOptions,
  nextCid: () => string,
  retryClock: ReturnType<typeof createRetryClock>,
) {
  const dbPath = options.path ?? ':memory:'
  live = createLiveSources({
    rest: { baseUrl: okx.url },
    stream: { wsUrl: okx.wsUrl, reconnectMs: 20, log: () => {} },
    account: {
      baseUrl: okx.url,
      wsUrl: okx.wsUrl,
      sideLookupTimeoutMs: options.sideLookupTimeoutMs,
      retryClock,
    },
    vault: createMemoryVault(),
    trading: (scope, venues) => createTrading({ scope, path: dbPath, replayVenues: ['okx'], venues }),
  })
  const scope = live.hub.scope(MAIN_PRINCIPAL)!
  const trading: Trading = scope.trading!
  activeTrading = trading
  await trading.ready
  const records = {
    accounts: new Map<string, Account>(),
    trades: new Map<string, Trade>(),
    orders: new Map<string, Order>(),
    intents: new Map<string, Intent>(),
  }
  let state: TradingState | null = null
  abort = new AbortController()
  const call = { role: 'ui' as const, signal: abort.signal, fail: () => {} }
  trading.host.stream('ledger.watch', {}, {
    ...call,
    data: (body: unknown) => {
      for (const item of body as LedgerWatchItem[]) {
        if (item.type === 'reset') for (const map of Object.values(records)) map.clear()
        if (item.type !== 'record') continue
        const map = (records as Record<string, Map<string, unknown>>)[item.kind]
        if (!map) continue
        const record = item.record as { id: string; deletedAt?: number | null }
        if (record.deletedAt) map.delete(record.id)
        else map.set(record.id, item.record)
      }
    },
  } as never)
  trading.host.stream('trading.watch', {}, {
    ...call,
    data: (body: unknown) => {
      for (const item of body as TradingWatchItem[]) if (item.kind === 'state') state = item.state
    },
  } as never)
  const manager = live.account!
  await manager.configure('c1', demo)
  manager.connect('c1')
  await until(() => manager.tradeSession() !== null, '账户通道连上、交易会话可用')
  await until(
    () => [...records.accounts.values()].some((item) => item.venue?.link === 'connected'),
    '账户进台账并标已连',
  )
  const accountId = [...records.accounts.values()][0].id
  const send = (op: string, params: Record<string, unknown>) =>
    trading.host.request(op as never, { cid: nextCid(), ...params }, call) as Promise<{
      ok: boolean
      id?: string
      code?: string
      message?: unknown
    }>
  const place = (request: Record<string, unknown>) =>
    send('order.place', {
      request: { account: accountId, instrument: BTC_PERP, side: 'buy', type: 'limit', qty: '0.03', ...request },
    })
  /** 品种目录是异步读的：读到之前下单会被拒（说明在 message 里），等到能下。 */
  const placeReady = async (request: Record<string, unknown>) => {
    for (let attempt = 0; attempt < 50; attempt += 1) {
      const result = await place(request)
      if (result.ok || result.code !== 'venue') return result
      await new Promise((resolve) => setTimeout(resolve, 40))
    }
    return place(request)
  }
  const orders = () => [...records.orders.values()]
  const trades = () => [...records.trades.values()]
  const restart = async () => {
    closeService()
    // 同一个假 OKX 的 IP 级建连窗口（3 次/秒）跨进程共享，上一次启动已用满 3 条连接（private、business、public），
    // 重启后的新进程内存限速器是空的；等上一个建连窗口滚过再连，不放宽 stop() 的超限检查。
    const waitMs = OKX_RULES.demo.pools.connects!.windowMs + 100 - (performance.now() - closedAt)
    if (waitMs > 0) await new Promise((resolve) => setTimeout(resolve, waitMs))
    return boot(okx, options, nextCid, retryClock)
  }
  return {
    okx,
    scope,
    manager,
    records,
    accountId,
    send,
    place,
    placeReady,
    orders,
    trades,
    trading,
    state: () => state,
    closeService,
    restart,
  }
}

export async function start(options: StartOptions = {}) {
  const retryClock = createRetryClock()
  fake = await startFakeOkx({ restNow: retryClock.now, demoInstruments: options.demoInstruments })
  fake.account.setConfig({
    perm: 'read_only,trade',
    ...(options.hedge ? { posMode: 'long_short_mode' } : {}),
    ...(options.acctLv ? { acctLv: options.acctLv } : {}),
  })
  let n = 0
  return boot(fake, options, () => `cid-${(n += 1)}`, retryClock)
}

export const posts = (okx: FakeOkx, path: string) => okx.account.writes().filter((item) => item.path === path)
/** 下单、撤单是发出就返回的（结果以后才回来）：等假 OKX 真的收到第 n 个请求。 */
export const received = (okx: FakeOkx, path: string, n = 1) =>
  until(() => posts(okx, path).length >= n, `假 OKX 收到第 ${n} 个 ${path} 请求`)
