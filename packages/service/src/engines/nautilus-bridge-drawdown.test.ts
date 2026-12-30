// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, describe, expect, it } from 'vite-plus/test'
import type { EngineView } from '@katanaview/market/wire/engine'
import type { EngineOrderGateway } from '@katanaview/market/wire/engine-orders'
import { until } from '../dev/binance-test-support.ts'
import { bridgeFrame, startFakeEngine, type FakeEngine } from '../dev/fake-engine.ts'
import { createEngineBridge, type EngineBridge } from './nautilus-bridge.ts'

// 账户回撤闸（k-atana#4097）：服务只转发，回执带引擎原话和 loosens，现值看下一帧快照。

const GATE = {
  warn_pct: '10',
  stop_pct: '15',
  enabled: true,
  since: 1,
  missing: [],
  currency: 'USD',
  status: 'ok',
  drawdown_pct: '2.00',
  peak_equity: '1000',
  equity: '980',
  at: 1,
}

let fake: FakeEngine
let bridge: EngineBridge | undefined
afterEach(async () => {
  bridge?.close()
  bridge = undefined
  await fake.close()
})

async function setup(gate: Record<string, unknown> = GATE, stopTimeoutMs = 2000) {
  fake = await startFakeEngine()
  bridge = createEngineBridge({ url: fake.url, stopTimeoutMs })
  const views: EngineView[] = []
  bridge.watch((view) => views.push(view))
  const frame = bridgeFrame()
  fake.push({ ...frame, engine: { ...(frame.engine as Record<string, unknown>), drawdown_gate: gate } })
  await until(() => views.at(-1)?.snapshot != null)
  return { bridge, gate: () => views.at(-1)!.snapshot?.engine.drawdownGate }
}

describe('改账户回撤闸', () => {
  it('收紧直接写；线和起用时间随下一帧读回', async () => {
    const { bridge, gate } = await setup()
    const result = await bridge.setDrawdownGate({ enabled: true, warnPct: '8', stopPct: '12', confirmed: false })
    expect(result).toEqual({ ok: true, message: '已写入, 下一次账户快照起生效' })
    expect(fake.commands.at(-1)).toEqual({
      type: 'account.set_drawdown_gate',
      enabled: true,
      warn_pct: '8',
      stop_pct: '12',
      confirmed: false,
    })
    await until(() => gate()?.stopPct === '12')
    expect(gate()).toMatchObject({ enabled: true, warnPct: '8' })
    expect(gate()?.since).toBeGreaterThan(1)
  })

  it('放宽没确认被拒并带 loosens；确认后才写。关闸不带线', async () => {
    const { bridge, gate } = await setup()
    const refused = await bridge.setDrawdownGate({ enabled: false, warnPct: '8', stopPct: '12', confirmed: false })
    expect(refused).toMatchObject({ ok: false, loosens: ['enabled'] })
    expect(fake.commands.at(-1)).toEqual({ type: 'account.set_drawdown_gate', enabled: false, confirmed: false })
    expect(gate()?.enabled).toBe(true)
    expect(await bridge.setDrawdownGate({ enabled: false, confirmed: true })).toMatchObject({ ok: true })
    await until(() => gate()?.enabled === false)
  })

  it('引擎拒绝的话原样带回；不回执时下一条不发，免得认错回执', async () => {
    const { bridge } = await setup(GATE, 100)
    fake.ack = { mode: 'fail', message: '实盘必须有回撤线, 不能关; 可以改线' }
    expect(await bridge.setDrawdownGate({ enabled: false, confirmed: true })).toEqual({
      ok: false,
      message: '实盘必须有回撤线, 不能关; 可以改线',
    })
    fake.ack = { mode: 'silent' }
    const change = { enabled: true, warnPct: '8', stopPct: '12', confirmed: false }
    // 没等到回执不等于没改：标出来，界面等快照读回
    const first = bridge.setDrawdownGate(change)
    await until(() => fake.commands.length === 2)
    const sent = fake.commands.length
    expect((await bridge.setDrawdownGate(change)).message).toContain('still waiting')
    // 内容不同的那一条没发出去：说没发，不说可能已经改了
    expect(await bridge.setDrawdownGate({ ...change, warnPct: '6', stopPct: '9' })).toMatchObject({ error: 'busy' })
    expect(fake.commands.length).toBe(sent)
    expect(await first).toMatchObject({ ok: false, error: 'unanswered' })
  })
})

describe('交易锁锁着时改账户回撤闸', () => {
  const lockedGateway: EngineOrderGateway = {
    gated: () => true,
    locked: () => true,
    watch: () => () => {},
    backlog: () => [],
    handle: () => {
      throw new Error('no order intent in this test')
    },
  }
  const locked = async (gate: Record<string, unknown> = GATE) => {
    const rig = await setup(gate)
    rig.bridge.attachOrders!(lockedGateway)
    return rig
  }
  const change = (warnPct: string, stopPct: string) => ({ enabled: true, warnPct, stopPct, confirmed: true })

  it.each([
    ['调高线', change('12', '18')],
    ['一条收紧一条放宽', change('8', '18')],
    ['关闸', { enabled: false, confirmed: true }],
  ])('%s：带了 confirmed 也拒，引擎什么都不写', async (_name, input) => {
    const { bridge, gate } = await locked()
    expect(await bridge.setDrawdownGate(input)).toEqual({
      ok: false,
      error: 'trading_locked',
      message: expect.stringContaining('trading is locked'),
    })
    expect(fake.commands.at(-1)).toMatchObject({ type: 'account.set_drawdown_gate', confirmed: false })
    expect(gate()).toMatchObject({ enabled: true, warnPct: '10', stopPct: '15', since: 1 })
  })

  it('收紧照写', async () => {
    const { bridge, gate } = await locked()
    expect(await bridge.setDrawdownGate(change('8', '12'))).toMatchObject({ ok: true })
    await until(() => gate()?.stopPct === '12')
  })

  it('开启照写', async () => {
    const off = { ...GATE, enabled: false, warn_pct: null, stop_pct: null }
    const { bridge, gate } = await locked(off)
    expect(await bridge.setDrawdownGate(change('10', '15'))).toMatchObject({ ok: true })
    await until(() => gate()?.enabled === true)
  })
})

// 账户回撤停止单（engine.exceptions 里 kind="account_drawdown_stop"，k-atana#4117）：走 exception.resolve。
const stopRow = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  kind: 'account_drawdown_stop',
  market: 'OKX',
  strategy_id: null,
  account: 'crypto_okx-live',
  why: '账户回撤到停止线',
  since: 1,
  action: 'confirm',
  todo: '看过当前回撤, 决定是否恢复开仓',
  releases: '现在回撤 16.00%, 停止线 15.00%。解除后高点不变',
  missing: null,
  releasable: true,
  token: 'k1',
  drawdown_pct: '16.00',
  stop_pct: '15.00',
  next_stop_pct: '20.00',
  ...over,
})

describe('处理账户回撤停止单', () => {
  const missing = '现在解不了: 读不到当前回撤 (没有状态文件)'
  const unreadable = stopRow('ex-2', {
    market: 'ashare',
    missing,
    releases: missing,
    token: 'k2',
    releasable: false,
    drawdown_pct: null,
    stop_pct: null,
    next_stop_pct: null,
  })

  async function stopped(stopTimeoutMs = 2000) {
    fake = await startFakeEngine()
    bridge = createEngineBridge({ url: fake.url, stopTimeoutMs })
    const views: EngineView[] = []
    bridge.watch((view) => views.push(view))
    const frame = bridgeFrame()
    const exceptions = [stopRow('ex-1'), unreadable]
    fake.push({ ...frame, engine: { ...(frame.engine as Record<string, unknown>), exceptions } })
    await until(() => views.at(-1)?.snapshot != null)
    return { bridge, rows: () => views.at(-1)!.snapshot!.engine.exceptions! }
  }

  it('只关这一张；回执的话原样带回，那一行随下一帧消失；读不到的百分数是 null', async () => {
    const { bridge, rows } = await stopped()
    expect(rows()[1]).toMatchObject({ drawdown_pct: null, stop_pct: null, next_stop_pct: null, missing })
    expect(await bridge.resolve({ id: 'ex-1', token: 'k1', reason: ' 看过 ' })).toEqual({
      ok: true,
      message: '现在回撤 16.00%, 停止线 15.00%。解除后高点不变',
    })
    expect(fake.commands).toEqual([{ type: 'exception.resolve', id: 'ex-1', token: 'k1', reason: '看过' }])
    await until(() => rows().length === 1)
    expect(rows()[0]!.id).toBe('ex-2')
  })

  it('还差什么的和旧 token 都被引擎拒，原话带回', async () => {
    const { bridge, rows } = await stopped()
    expect(await bridge.resolve({ id: 'ex-2', token: 'k2' })).toEqual({ ok: false, message: missing })
    expect(await bridge.resolve({ id: 'ex-1', token: 'old' })).toEqual({
      ok: false,
      message: '情况变了, 看最新的再确认',
    })
    expect(rows()).toHaveLength(2)
  })

  it('没等到回执时标出来；晚到的回执不会记到下一张单子或下一把锁上', async () => {
    const { bridge } = await stopped(100)
    fake.ack = { mode: 'silent' }
    const first = bridge.resolve({ id: 'ex-1', token: 'k1' })
    const release = bridge.release({ lock: 'halt', id: null, token: 't1' })
    await until(() => fake.commands.length === 2)
    const sent = fake.commands.length
    const other = await bridge.resolve({ id: 'ex-2', token: 'k2' })
    expect(other).toMatchObject({ ok: false, busy: true, message: expect.stringContaining('still waiting') as string })
    expect(other).not.toHaveProperty('unanswered')
    expect((await bridge.release({ lock: 'halt', id: null, token: 't1' })).message).toContain('still waiting')
    expect(fake.commands.length).toBe(sent)
    expect(await first).toMatchObject({ ok: false, unanswered: true })
    expect(await release).toMatchObject({ ok: false, unanswered: true })
  })

  it('交易锁锁着时服务拒，不发给引擎', async () => {
    const { bridge } = await stopped()
    bridge.attachOrders!({ locked: () => true, gated: () => true, watch: () => () => {}, backlog: () => [] } as never)
    const sent = fake.commands.length
    expect(await bridge.resolve({ id: 'ex-1', token: 'k1' })).toMatchObject({ ok: false, error: 'trading_locked' })
    expect(fake.commands.length).toBe(sent)
  })
})
