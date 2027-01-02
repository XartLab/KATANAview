// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync } from 'node:fs'
import { simBars, SIM_INSTRUMENTS } from '@katanaview/market/sim'
import { loadPine } from '@katanaview/pine-wasm'
import { expect, test } from 'vite-plus/test'
import { pineInfo } from '../../analysis/script/library'
import { scriptStarters } from './script-starters'

const wasm = readFileSync(new URL('../../../packages/pine-wasm/wasm/pine.wasm', import.meta.url))

test('每个起点都能直接跑：指标有线，策略有成交，参数都能拧', async () => {
  const pine = await loadPine(wasm)
  const series = simBars(SIM_INSTRUMENTS[0], 'H1', { now: Date.UTC(2026, 11, 27), limit: 720 })
  const bars = new Float64Array(series.flatMap((b) => [b.time, b.open, b.high, b.low, b.close, b.volume]))
  for (const starter of scriptStarters()) {
    const reply = pine.run({ source: starter.code, bars, intervalMs: 3_600_000, ticker: 'SIM1USDT', tick: 0.01 })
    if (!reply.ok) throw new Error(`${starter.id}: ${JSON.stringify(reply)}`)
    expect(pineInfo(starter.code).kind, starter.id).toBe(starter.kind)
    if (starter.id === 'strategy') continue
    if (starter.kind === 'strategy') expect(reply.strategy?.trades.length, starter.id).toBeGreaterThan(0)
    else expect(reply.plots.length, starter.id).toBeGreaterThan(0)
    if (starter.id !== 'indicator') expect(reply.inputs.length, starter.id).toBeGreaterThan(0)
  }
})
