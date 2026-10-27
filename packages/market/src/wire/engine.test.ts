// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { createReplayRegistry } from './clock.ts'
import {
  engineFresh,
  engineSnapshotSchema,
  ENGINE_STALE_MS,
  ENGINE_STOP_REASON_MAX,
  type EngineHost,
  type EngineView,
} from './engine.ts'
import type { ServerFrame } from './protocol.ts'
import { createChannelServer } from './serve.ts'
import { manualClock, START } from './test-support.ts'
import type { Role } from './trading.ts'

// 引擎这一族 op（#409）：只给 ui、没配引擎回 unavailable、watch 推现状、stop 带回执；以及桥的帧怎么校验。

const VIEW: EngineView = { link: 'connecting', url: 'ws://127.0.0.1:47710', snapshot: null, receivedAt: null }

function setup(role: Role, engine?: EngineHost) {
  const clock = manualClock(START)
  const frames: ServerFrame[] = []
  const server = createChannelServer({
    version: 'test',
    role,
    clock,
    replays: createReplayRegistry(clock),
    sources: { list: () => [], subscribe: () => () => {} },
    resolve: () => null,
    send: (text) => frames.push(JSON.parse(text) as ServerFrame),
    protocolError: () => {},
    ...(engine ? { engine } : {}),
  })
  const open = (id: string, op: string, params: Record<string, unknown> = {}) =>
    server.receive(JSON.stringify({ type: 'open', id, op, params }))
  return { frames, open }
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

describe('engine.watch / engine.stop', () => {
  it('agent 角色调不了（停引擎、看引擎账户都只给界面）', () => {
    const { frames, open } = setup('agent', { watch: () => () => {}, stop: async () => ({ ok: true }) })
    open('a', 'engine.watch')
    open('b', 'engine.stop')
    expect(frames.map((frame) => frame.type === 'error' && frame.code)).toEqual(['forbidden', 'forbidden'])
  })

  it('服务没配引擎：回 unavailable', () => {
    const { frames, open } = setup('ui')
    open('a', 'engine.watch')
    expect(frames[0]).toMatchObject({ type: 'error', code: 'unavailable' })
  })

  it('watch 推现状，stop 带回回执并结束通道', async () => {
    let push: (view: EngineView) => void = () => {}
    let stops = 0
    const { frames, open } = setup('ui', {
      watch(on) {
        push = on
        on(VIEW)
        return () => {}
      },
      stop: async () => {
        stops += 1
        return { ok: false, message: '引擎没有连上' }
      },
    })
    open('w', 'engine.watch')
    push({ ...VIEW, link: 'connected' })
    expect(frames.filter((frame) => frame.type === 'data').map((frame) => frame.type === 'data' && frame.body)).toEqual(
      [[VIEW], [{ ...VIEW, link: 'connected' }]],
    )
    open('s', 'engine.stop')
    await flush()
    expect(stops).toBe(1)
    expect(frames.slice(-2)).toEqual([
      { type: 'data', id: 's', body: { ok: false, message: '引擎没有连上' } },
      { type: 'done', id: 's' },
    ])
  })

  it('stop 把人填的原因去掉首尾空白交给引擎；空的、只有空白的当没填', async () => {
    const reasons: (string | undefined)[] = []
    const { frames, open } = setup('ui', {
      watch: () => () => {},
      stop: async (reason) => {
        reasons.push(reason)
        return { ok: true }
      },
    })
    open('a', 'engine.stop', { reason: ' 核对持仓 ' })
    open('b', 'engine.stop', { reason: '  ' })
    open('c', 'engine.stop')
    open('d', 'engine.stop', { reason: 'x'.repeat(ENGINE_STOP_REASON_MAX + 1) })
    open('e', 'engine.stop', { why: '多出来的键' })
    await flush()
    expect(reasons).toEqual(['核对持仓', undefined, undefined])
    expect(frames.filter((frame) => frame.type === 'error').map((frame) => frame.type === 'error' && frame.id)).toEqual(
      ['d', 'e'],
    )
  })
})

describe('桥的帧', () => {
  it('版本不对的帧不收', () => {
    expect(engineSnapshotSchema.safeParse({ v: 2, type: 'snapshot' }).success).toBe(false)
  })

  it('等信号的策略（没有计划、空仓）也收', () => {
    const idle = {
      strategy_id: 'Trend-btc',
      plan_id: null,
      instrument_id: 'BTC-USDT-SWAP.OKX',
      side: 'flat',
      state: 'RUNNING',
      done: false,
      entry_price: null,
      stop_price: null,
      extreme: null,
      errors: [],
    }
    const frame = {
      v: 1,
      type: 'snapshot',
      engine: { node: 'katana-engine', exec: 'okx-demo', venue: 'OKX', state: 'running', ts: START },
      account: { account_id: null, balances: [] },
      strategies: [idle],
      orders: [],
      fills: [],
      positions: [],
    }
    const parsed = engineSnapshotSchema.parse(frame)
    expect(parsed.strategies[0]).toMatchObject({ planId: null, side: 'flat' })
    expect(engineSnapshotSchema.safeParse({ ...frame, strategies: [{ ...idle, side: 'sideways' }] }).success).toBe(
      false,
    )
  })

  it('常驻节点停着时带停止原因；老引擎不带这个字段时当作没停', () => {
    const frame = {
      v: 1,
      type: 'snapshot',
      engine: { node: 'katana-engine', exec: 'okx-demo', venue: 'OKX', state: 'stopped', ts: START },
      account: { account_id: null, balances: [] },
      strategies: [],
      orders: [],
      fills: [],
      positions: [],
    }
    expect(engineSnapshotSchema.parse(frame).engine.halted).toBeNull()
    const halted = { ...frame, engine: { ...frame.engine, halted: '面板发来停止 (2026-10-22T23:00:00+00:00)' } }
    expect(engineSnapshotSchema.parse(halted).engine.halted).toBe('面板发来停止 (2026-10-22T23:00:00+00:00)')
  })

  it('策略库（k-atana #197）：收整个库，运行中的策略带编号和版本；老引擎不带这两样也收', () => {
    const base = {
      v: 1,
      type: 'snapshot',
      engine: { node: 'katana-engine', exec: 'sandbox', venue: 'OKX', state: 'running', ts: START },
      account: { account_id: null, balances: [] },
      orders: [],
      fills: [],
      positions: [],
    }
    const strategy = {
      strategy_id: 'Trend-trend_donchian',
      plan_id: null,
      instrument_id: 'BTC-USDT-SWAP.OKX',
      side: 'flat',
      state: 'RUNNING',
      done: false,
      entry_price: null,
      stop_price: null,
      extreme: null,
      errors: [],
    }
    const entry = {
      id: 'trend_donchian',
      name: '唐奇安突破趋势跟随',
      version: '1.0.0',
      status: 'research',
      markets: ['crypto'],
      entry: 'strategy:TrendStrategy',
      config: 'strategy:TrendConfig',
      summary: '收盘突破前 N 根通道入场',
      sources: ['Way of the Turtle'],
      params: { risk: '30', entry_period: 20 },
      path: 'backend/app/execution/strategies/trend_donchian',
    }
    const parsed = engineSnapshotSchema.parse({
      ...base,
      strategies: [{ ...strategy, catalog_id: 'trend_donchian', catalog_version: '1.0.0' }],
      catalog: [entry],
    })
    expect(parsed.strategies[0]).toMatchObject({ catalogId: 'trend_donchian', catalogVersion: '1.0.0' })
    expect(parsed.catalog).toEqual([
      {
        id: 'trend_donchian',
        name: '唐奇安突破趋势跟随',
        version: '1.0.0',
        status: 'research',
        markets: ['crypto'],
        summary: '收盘突破前 N 根通道入场',
        sources: ['Way of the Turtle'],
        params: { risk: '30', entry_period: 20 },
        path: 'backend/app/execution/strategies/trend_donchian',
      },
    ])
    const old = engineSnapshotSchema.parse({ ...base, strategies: [strategy] })
    expect(old.catalog).toEqual([])
    expect(old.strategies[0]).toMatchObject({ catalogId: null, catalogVersion: null })
  })

  it('人工干预记录（#708）：带了换成驼峰、ISO 时间换成毫秒；不带是 null（引擎未提供），读不出的时间是 null', () => {
    const base = {
      v: 1,
      type: 'snapshot',
      engine: { node: 'katana-engine', exec: 'okx-demo', venue: 'OKX', state: 'running', ts: START },
      account: { account_id: null, balances: [] },
      strategies: [],
      orders: [],
      fills: [],
      positions: [],
    }
    expect(engineSnapshotSchema.parse(base).interventions).toBeNull()
    expect(engineSnapshotSchema.parse({ ...base, interventions: [] }).interventions).toEqual([])
    const parsed = engineSnapshotSchema.parse({
      ...base,
      interventions: [
        {
          recorded_at: '2026-10-25T01:02:03.456789+00:00',
          action: 'stop',
          source: 'panel',
          reason: '核对持仓',
          before: { stop_requested: false },
          after: { stop_requested: true },
          outcome: 'requested',
        },
        { recorded_at: START, action: 'resume', source: 'cli', reason: '已核对' },
        { recorded_at: 'yesterday', action: 'stop', source: 'panel', reason: 'panel stop (未填)' },
      ],
    })
    expect(parsed.interventions).toEqual([
      { recordedAt: Date.UTC(2026, 9, 25, 1, 2, 3, 456), action: 'stop', source: 'panel', reason: '核对持仓' },
      { recordedAt: START, action: 'resume', source: 'cli', reason: '已核对' },
      { recordedAt: null, action: 'stop', source: 'panel', reason: 'panel stop (未填)' },
    ])
    expect(
      engineSnapshotSchema.safeParse({ ...base, interventions: [{ recorded_at: START, action: 'stop' }] }).success,
    ).toBe(false)
  })

  it('连着、而且最近收到过一帧才算活着', () => {
    const at = 1_000_000
    expect(engineFresh({ ...VIEW, link: 'connected', receivedAt: at }, at + ENGINE_STALE_MS)).toBe(true)
    expect(engineFresh({ ...VIEW, link: 'connected', receivedAt: at }, at + ENGINE_STALE_MS + 1)).toBe(false)
    expect(engineFresh({ ...VIEW, link: 'connecting', receivedAt: at }, at)).toBe(false)
  })
})
