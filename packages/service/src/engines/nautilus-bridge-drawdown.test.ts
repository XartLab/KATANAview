// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, describe, expect, it } from 'vite-plus/test'
import type { EngineView } from '@katanaview/market/wire/engine'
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
    expect((await bridge.setDrawdownGate(change)).ok).toBe(false)
    const sent = fake.commands.length
    expect((await bridge.setDrawdownGate(change)).message).toContain('still waiting')
    expect(fake.commands.length).toBe(sent)
  })
})
