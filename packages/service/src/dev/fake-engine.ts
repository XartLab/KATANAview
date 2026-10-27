// SPDX-License-Identifier: AGPL-3.0-only
// 假的引擎桥（测试用）：本机一个真的 WebSocket，照 k-atana engine_node 的协议 v1 推快照、收停止指令。
// 真引擎是 Python 的 Nautilus 节点（不在这个仓库）；这里只模仿它的线上行为，帧的样子取自它的 snapshot.py。
// 停止指令照 k-atana #220 的 bridge.py 记一条人工干预（原因去空白，没填记「panel stop (未填)」），并随之后的快照发出（interventions）：
// 现在的真引擎只写进自己的 interventions.jsonl、快照里不带（#708）；要模仿它，推的帧里自己写 interventions: undefined。

import type { AddressInfo } from 'node:net'
import { WebSocketServer, type WebSocket } from 'ws'

type Frame = Record<string, unknown>

export type FakeEngine = {
  url: string
  /** 推一帧快照给所有连着的客户端，并留给之后连上的。 */
  push(frame: Frame): void
  /** 收到的指令（原样）。 */
  commands: unknown[]
  /** 收到的停止记成的人工干预（桥上的样子，snake_case）；推快照时带上，帧里自己有 interventions 键的除外。 */
  interventions: Frame[]
  /** 停止回执怎么回：ok、失败、或者不回（测超时）。 */
  ack: { mode: 'ok' | 'fail' | 'silent'; message?: string }
  /** 断开所有客户端（测重连）。 */
  drop(): void
  close(): Promise<void>
}

/** 一帧快照的样子（k-atana engine_node/snapshot.py 的字段）；overrides 盖在顶层上。 */
export function bridgeFrame(overrides: Frame = {}): Frame {
  return {
    v: 1,
    type: 'snapshot',
    engine: { node: 'katana-engine', exec: 'replay', venue: 'OKX', state: 'running', ts: 1_790_000_000_000 },
    account: { account_id: 'OKX-001', balances: [{ currency: 'USDT', total: '10000', free: '9990', locked: '10' }] },
    strategies: [
      {
        strategy_id: 'Plan-demo',
        plan_id: 'demo',
        instrument_id: 'BTC-USDT-SWAP.OKX',
        side: 'long',
        state: 'RUNNING',
        done: false,
        entry_price: '67221',
        stop_price: '68931',
        extreme: '69531',
        errors: [],
        catalog_id: null,
        catalog_version: null,
      },
    ],
    // 策略库（k-atana #197 起每帧都带）；人写的计划不在库里，上面 catalog_id 为 null。
    catalog: [
      {
        id: 'trend_donchian',
        name: 'Donchian breakout trend',
        version: '1.0.0',
        status: 'research',
        markets: ['crypto'],
        entry: 'strategy:TrendStrategy',
        config: 'strategy:TrendConfig',
        summary: 'Close breaks the prior N-bar channel; initial stop 2 ATR, trailing stop 3 ATR',
        sources: ['Curtis Faith, Way of the Turtle, 2007, ch. 5-6'],
        params: { instrument_id: 'BTC-USDT-SWAP.OKX', risk: '30', entry_period: 20, atr_period: 20 },
        path: 'backend/app/execution/strategies/trend_donchian',
      },
    ],
    orders: [
      {
        client_order_id: 'O-1',
        venue_order_id: 'OKX-1-1',
        strategy_id: 'Plan-demo',
        instrument_id: 'BTC-USDT-SWAP.OKX',
        order_side: 'BUY',
        order_type: 'MARKET',
        order_status: 'FILLED',
        quantity: '0.01',
        filled_qty: '0.01',
        price: null,
        trigger_price: null,
        avg_px: '67221',
        reduce_only: false,
        plan_id: 'demo',
        role: 'entry',
        ts_last: 1_790_000_000_000,
      },
      {
        client_order_id: 'O-2',
        venue_order_id: 'OKX-1-2',
        strategy_id: 'Plan-demo',
        instrument_id: 'BTC-USDT-SWAP.OKX',
        order_side: 'SELL',
        order_type: 'STOP_MARKET',
        order_status: 'ACCEPTED',
        quantity: '0.01',
        filled_qty: '0',
        price: null,
        trigger_price: '68931',
        avg_px: null,
        reduce_only: true,
        plan_id: 'demo',
        role: 'stop',
        ts_last: 1_790_000_000_000,
      },
    ],
    fills: [
      {
        trade_id: 'T-1',
        client_order_id: 'O-1',
        venue_order_id: 'OKX-1-1',
        strategy_id: 'Plan-demo',
        instrument_id: 'BTC-USDT-SWAP.OKX',
        order_side: 'BUY',
        last_qty: '0.01',
        last_px: '67221',
        commission: '0.336105',
        commission_currency: 'USDT',
        ts_event: 1_790_000_000_000,
      },
    ],
    positions: [
      {
        instrument_id: 'BTC-USDT-SWAP.OKX',
        strategy_id: 'Plan-demo',
        position_side: 'LONG',
        quantity: '0.01',
        avg_px_open: '67221',
        realized_pnl: '-0.336105',
        unrealized_pnl: '23.1',
        ts_opened: 1_790_000_000_000,
      },
    ],
    ...overrides,
  }
}

export async function startFakeEngine(): Promise<FakeEngine> {
  const server = new WebSocketServer({ host: '127.0.0.1', port: 0 })
  await new Promise<void>((resolve) => server.once('listening', () => resolve()))
  const clients = new Set<WebSocket>()
  let last: string | null = null
  let lastFrame: Frame | null = null
  const fake: FakeEngine = {
    url: `ws://127.0.0.1:${(server.address() as AddressInfo).port}`,
    commands: [],
    interventions: [],
    ack: { mode: 'ok' },
    push(frame) {
      lastFrame = frame
      last = JSON.stringify('interventions' in frame ? frame : { ...frame, interventions: fake.interventions })
      for (const client of clients) client.send(last)
    },
    drop() {
      for (const client of clients) client.terminate()
      clients.clear()
    },
    close: () =>
      new Promise<void>((resolve) => {
        for (const client of clients) client.terminate()
        server.close(() => resolve())
      }),
  }
  server.on('connection', (client) => {
    clients.add(client)
    if (last) client.send(last)
    client.on('close', () => clients.delete(client))
    client.on('message', (data: Buffer) => {
      const command = JSON.parse(data.toString('utf8')) as { type?: unknown; reason?: unknown }
      fake.commands.push(command)
      if (command.type === 'stop') {
        const reason = typeof command.reason === 'string' ? command.reason.trim() : ''
        fake.interventions.push({
          recorded_at: new Date().toISOString(),
          action: 'stop',
          source: 'panel',
          // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 照抄 k-atana bridge.py 记的原文，不是界面文案
          reason: reason || 'panel stop (未填)',
        })
      }
      if (fake.ack.mode === 'silent') return
      client.send(
        JSON.stringify({
          v: 1,
          type: 'ack',
          cmd: 'stop',
          ok: fake.ack.mode === 'ok',
          ...(fake.ack.message ? { message: fake.ack.message } : {}),
        }),
      )
      // 回执之后的下一帧带上这条干预（真引擎每 0.5 秒推一帧，这里不定时推，收到停止就补推一帧）。
      if (lastFrame) fake.push(lastFrame)
    })
  })
  return fake
}
