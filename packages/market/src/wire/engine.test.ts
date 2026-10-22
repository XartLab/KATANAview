// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { createReplayRegistry } from './clock.ts'
import { engineFresh, engineSnapshotSchema, ENGINE_STALE_MS, type EngineHost, type EngineView } from './engine.ts'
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
  const open = (id: string, op: string) => server.receive(JSON.stringify({ type: 'open', id, op, params: {} }))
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

  it('连着、而且最近收到过一帧才算活着', () => {
    const at = 1_000_000
    expect(engineFresh({ ...VIEW, link: 'connected', receivedAt: at }, at + ENGINE_STALE_MS)).toBe(true)
    expect(engineFresh({ ...VIEW, link: 'connected', receivedAt: at }, at + ENGINE_STALE_MS + 1)).toBe(false)
    expect(engineFresh({ ...VIEW, link: 'connecting', receivedAt: at }, at)).toBe(false)
  })
})
