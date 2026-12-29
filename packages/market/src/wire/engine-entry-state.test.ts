// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { engineSnapshotSchema } from './engine.ts'

// 引擎每帧都给、面板以前丢掉的几个数（k-atana snapshot.py，2026-12-26 读 49ed53771）。
const frame = (patch: { engine?: object; strategy?: object; instance?: object } = {}) => ({
  v: 2,
  type: 'snapshot',
  engine: { node: 'n', exec: 'sandbox', venue: 'OKX', state: 'running', ts: 1, ...patch.engine },
  account: { account_id: 'A', balances: [] },
  strategies: [
    {
      strategy_id: 'Trend-a',
      plan_id: null,
      instrument_id: 'BTC-USDT-SWAP.OKX',
      side: 'flat',
      state: 'RUNNING',
      done: false,
      entry_price: null,
      stop_price: null,
      extreme: null,
      errors: [],
      ...patch.strategy,
    },
  ],
  instances: [
    {
      id: 'Trend-a',
      catalog_id: 'trend',
      catalog_version: '1',
      account: 'A',
      symbols: ['BTC-USDT-SWAP.OKX'],
      params: {},
      state: 'running',
      ...patch.instance,
    },
  ],
  orders: [],
  fills: [],
  positions: [],
})

describe('引擎的开仓与回撤状态', () => {
  it('能不能开仓、为什么、行情、止损距离都收下', () => {
    const snapshot = engineSnapshotSchema.parse(
      frame({
        strategy: {
          can_open: false,
          blocked_reason: '指标还没热好',
          stop_distance_pct: '2.31',
          data_feeds: [{ waiting_for: 'BTC K 线', every_secs: 60, last_received_ms: null, ok: false }],
        },
      }),
    )
    expect(snapshot.strategies[0]).toMatchObject({
      canOpen: false,
      blockedReason: '指标还没热好',
      stopDistancePct: '2.31',
      dataFeeds: [{ waitingFor: 'BTC K 线', everySecs: 60, lastReceivedMs: null, ok: false }],
    })
  })

  it('实例回撤：没设线是 null，老引擎没有这个键', () => {
    const drawdown = { stop: '100', currency: 'USDT', peak_pnl: '5E+1', pnl: '-30', tripped: false, reason: null }
    expect(engineSnapshotSchema.parse(frame({ instance: { drawdown } })).instances[0].drawdown).toEqual({
      stop: '100',
      currency: 'USDT',
      peakPnl: '50',
      pnl: '-30',
      tripped: false,
      reason: null,
    })
    expect(engineSnapshotSchema.parse(frame({ instance: { drawdown: null } })).instances[0].drawdown).toBeNull()
    expect(engineSnapshotSchema.parse(frame()).instances[0]).not.toHaveProperty('drawdown')
    expect(engineSnapshotSchema.parse(frame()).strategies[0]).not.toHaveProperty('canOpen')
  })

  it('连亏暂停的锁不让整帧作废', () => {
    const lock = {
      lock: 'loss_streak',
      id: 'Trend-a',
      why: '连亏 3 笔',
      effect: '',
      since: 1,
      token: 't',
      releasable: true,
    }
    expect(engineSnapshotSchema.parse(frame({ engine: { locks: [lock] } })).engine.locks?.[0].lock).toBe('loss_streak')
  })
})
