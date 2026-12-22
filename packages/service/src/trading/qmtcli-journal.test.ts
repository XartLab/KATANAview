// SPDX-License-Identifier: AGPL-3.0-only
import { createLedger, createMemoryPort, type Account, type Trip } from '@katanaview/ledger'
import type { LedgerWatchItem } from '@katanaview/market/wire/trading'
import { afterEach, expect, it } from 'vite-plus/test'
import { MAIN_PRINCIPAL } from '../access.ts'
import { createMemoryVault } from '../dev/memory-vault.ts'
import { until } from '../dev/okx-rig.ts'
import { createLiveSources, type LiveSources } from '../exchanges/okx/live.ts'
import { createQmtManager, type QmtManager } from '../exchanges/qmt/manager.ts'
import type { RunQmtcli } from '../exchanges/qmt/qmtcli.ts'
import { qmtVenueFactories } from '../exchanges/qmt/venue.ts'
import { createTrading, type Trading } from './ops.ts'

// QMT（qmtcli 只读）的成交到交易日志（#2867 第 3 条）：qmtcli → QMT 管理器 → 网关的回报入口 → 服务台账 → ledger.watch →
// 界面台账的镜像（同 src/execution/client.ts 的做法）→ 一笔笔交易（日志、盈亏日历读的就是它）。数字是编的。
const NOW = Date.parse('2026-11-06T15:30:00+08:00')

const OUT: Record<string, unknown> = {
  asset: { account_id: '880001', cash: 100400, total_asset: 106400 },
  positions: {
    '000001.SZ': {
      code: '000001.SZ',
      exchange_id: 'SZ',
      volume: 500,
      can_use_volume: 500,
      open_price: 12,
      market_value: 6000,
    },
  },
  orders: { orders: [] },
  trades: {
    trades: [
      {
        trade_id: 'T1',
        order_id: 'S1',
        code: '600000',
        exchange: 'SH',
        direction: 'buy',
        price: 10.1,
        volume: 1000,
        amount: 10100,
        trade_time: '093016',
      },
      {
        trade_id: 'T2',
        order_id: 'S2',
        code: '600000',
        exchange: 'SH',
        direction: 'sell',
        price: 10.5,
        volume: 1000,
        amount: 10500,
        trade_time: '140501',
      },
    ],
  },
}
const run: RunQmtcli = async (argv) => `${JSON.stringify({ ok: true, data: OUT[argv.at(-1)!] })}\n`

let live: LiveSources | null = null
let qmt: QmtManager | null = null
let abort: AbortController | null = null
afterEach(() => {
  abort?.abort()
  qmt?.close()
  live?.close()
  live = qmt = abort = null
})

it('qmtcli 读到的成交进了界面台账：账户 provider 是 qmt，一买一卖配成一笔已平的交易，持仓按对账补齐', async () => {
  const manager = createQmtManager({ vault: createMemoryVault(), runQmtcli: run, pollMs: 60_000, now: () => NOW })
  qmt = manager
  live = createLiveSources({
    vault: createMemoryVault(),
    trading: (scope, venues) => {
      const made = createTrading({
        scope,
        path: ':memory:',
        replayVenues: ['okx'],
        venues: [...venues, ...qmtVenueFactories(manager, { now: () => NOW })],
      })
      manager.attachLedger(made.reports)
      return made
    },
  })
  const trading: Trading = live.hub.scope(MAIN_PRINCIPAL)!.trading!
  await trading.ready

  const ui = createLedger({ open: () => Promise.resolve(createMemoryPort()) })
  await ui.ready
  const mirror = ui.claimMirror()
  let held: Record<string, unknown[]> = {}
  abort = new AbortController()
  trading.host.stream('ledger.watch', {}, {
    role: 'ui',
    signal: abort.signal,
    fail: () => {},
    data: (body: unknown) => {
      for (const item of body as LedgerWatchItem[]) {
        if (item.type === 'reset') mirror.reset()
        else if (item.type === 'record') (held[item.kind] ??= []).push(item.record)
        else if (item.type === 'synced') {
          mirror.apply(held as never)
          held = {}
        }
      }
    },
  } as never)

  expect((await manager.configure('q1', { command: 'qmtcli', env: 'live' })).ok).toBe(true)
  manager.connect('q1')
  const trips = () => ui.queryAll({ kind: 'trips' }) as Trip[]
  await until(() => trips().some((trip) => trip.closeTime !== null), '镜像里有一笔已平的交易')

  const account = (ui.queryAll({ kind: 'accounts' }) as Account[]).find((item) => item.external?.provider === 'qmt')
  expect(account).toMatchObject({ source: 'live', currency: 'CNY', external: { ref: 'qmt:880001' } })
  const closed = trips().filter((trip) => trip.closeTime !== null)
  expect(closed).toHaveLength(1)
  expect(closed[0]).toMatchObject({ accountId: account!.id, instrument: '600000.XSHG' })
  expect([Number(closed[0]!.pnl), closed[0]!.pnlCurrency]).toEqual([400, 'CNY'])
  expect(ui.journalRows().map((row) => row.accountId)).toEqual([account!.id])
  const positions = ui
    .derive()
    .positions(account!.id)
    .filter((row) => Number(row.qty) !== 0)
  expect(positions.map((row) => [row.instrument, row.qty])).toEqual([['000001.XSHE', '500']])
})
