// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from 'vite-plus/test'
import { createQmtcliReader, parseEnvelope, qmtTime, type RunQmtcli } from './qmtcli.ts'

// 形状照 qmtcli bridge/daqmt_server.py 的四个只读接口；数字是编的
const OUT: Record<string, unknown> = {
  asset: { account_id: '880001', cash: 50000.5, total_asset: 112605.05 },
  positions: {
    '600000.SH': {
      code: '600000.SH',
      instrument_id: '600000',
      exchange_id: 'SH',
      volume: 1000,
      can_use_volume: 600,
      open_price: 10.12,
      market_value: 10300,
    },
    '000001.SZ': { code: '000001.SZ', volume: 0, can_use_volume: 0, open_price: 0, market_value: 0 },
  },
  orders: {
    orders: [
      {
        order_id: 'S1',
        user_order_id: '',
        code: '600000.SH',
        direction: 'buy',
        price: 10.1,
        volume: 400,
        filled_volume: 400,
        status: 56,
        status_name: '已成交',
        order_time: '093015',
      },
    ],
  },
  trades: {
    trades: [
      {
        trade_id: 'T1',
        order_id: 'S1',
        code: '600000',
        exchange: 'SH',
        direction: 'buy',
        price: 10.1,
        volume: 300,
        amount: 3030,
        trade_time: '093016',
      },
      {
        trade_id: 'T2',
        order_id: 'S1',
        code: '600000',
        exchange: 'SH',
        direction: 'buy',
        price: 10.2,
        volume: 100,
        amount: 1020,
        trade_time: '093017',
      },
    ],
  },
}

const NOW = Date.parse('2026-12-17T07:00:00Z')
const fake: RunQmtcli = async (argv) => {
  const what = argv.at(-1)!
  return `${JSON.stringify({ ok: true, data: OUT[what] })}\n`
}

test('四个只读接口拼成一份快照：空仓剔掉、委托均价按成交算、时间按北京时间', async () => {
  const seen: string[][] = []
  const reader = createQmtcliReader({
    command: 'uv run qmtcli',
    now: () => NOW,
    run: async (argv, ms) => (seen.push([...argv]), fake(argv, ms)),
  })
  const { account, snapshot } = await reader.read()
  expect(account).toBe('880001')
  expect(seen.map((a) => a.join(' ')).sort()).toEqual([
    'uv run qmtcli account asset',
    'uv run qmtcli account orders',
    'uv run qmtcli account positions',
    'uv run qmtcli account trades',
  ])
  expect(snapshot.positions).toEqual([
    { code: '600000.SH', volume: 1000, can_use: 600, avg_price: '10.12', market_value: '10300' },
  ])
  expect(snapshot.asset).toEqual({ cash: '50000.5', frozen: '0', market_value: '10300', total: '112605.05' })
  expect(snapshot.orders[0]).toMatchObject({ order_id: 'S1', status: 'filled', traded: 400, avg_price: '10.125' })
  expect(snapshot.trades.map((t) => [t.code, t.time])).toEqual([
    ['600000.SH', Date.parse('2026-12-17T09:30:16+08:00')],
    ['600000.SH', Date.parse('2026-12-17T09:30:17+08:00')],
  ])
})

test('qmtcli 回 ok:false 时报错，不当成空账户', async () => {
  const reader = createQmtcliReader({
    command: 'qmtcli',
    run: async () => '{"ok": false, "error": "bridge not running"}\n',
  })
  await expect(reader.read()).rejects.toMatchObject({ kind: 'bridge' })
})

test('桥回的错误字段是对象时写成 JSON，不留 [object Object]', () => {
  expect(() => parseEnvelope('{"ok": false, "error": {"code": 7}}', 'asset')).toThrow('{"code":7}')
})

test('时间串：HHMMSS 当天、14 位全写、认不出用兜底', () => {
  expect(qmtTime('20261216 145959', NOW)).toBe(Date.parse('2026-12-16T14:59:59+08:00'))
  expect(qmtTime('', NOW)).toBe(NOW)
})

test('管理器：qmtcli 接法验过才存，连上把快照写进台账，连上就有下单会话（默认能下单）', async () => {
  const { createQmtManager } = await import('./manager.ts')
  const store = new Map<string, unknown>()
  const vault = {
    status: () => 'ok',
    read: (name: string) => (store.has(name) ? { ok: true, value: store.get(name) } : { ok: false, reason: 'missing' }),
    write: (name: string, value: unknown) => void store.set(name, value),
    remove: (name: string) => void store.delete(name),
    list: () => [...store.keys()],
  }
  const calls: string[] = []
  const sink = {
    link: (identity: { ref: string }, state: string) => calls.push(`link ${identity.ref} ${state}`),
    snapshot: (identity: { ref: string }, data: { positions: unknown[]; orders: unknown[] }) =>
      calls.push(`snapshot ${identity.ref} ${data.positions.length}/${data.orders.length}`),
    update: () => {},
    unresolvedSides: async () => [],
  }
  const manager = createQmtManager({ vault: vault as never, runQmtcli: fake, pollMs: 60_000, now: () => NOW })
  manager.attachLedger(sink as never)
  const done = await manager.configure('q1', { command: 'qmtcli', env: 'live' })
  expect(done.ok).toBe(true)
  manager.connect('q1')
  await new Promise((resolve) => setTimeout(resolve, 20))
  expect(calls).toEqual(['link qmt:880001 connected', 'snapshot qmt:880001 1/1'])
  expect(manager.connections()[0]).toMatchObject({ link: 'live', uid: '880001', trading: 'enabled', warnings: [] })
  expect(manager.sessionOf('qmt:880001')).not.toBeNull()
  expect(manager.sessionOf('qmt:880001')?.readiness()).toBe('ok')
  manager.close()
  expect(calls.at(-1)).toBe('link qmt:880001 disconnected')
})
