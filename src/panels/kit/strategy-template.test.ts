// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync } from 'node:fs'
import { simBars, SIM_INSTRUMENTS } from '@katanaview/market/sim'
import { loadPine } from '@katanaview/pine-wasm'
import { describe, expect, it, vi } from 'vite-plus/test'
import { declaresStrategy } from '../../analysis/pine/declaration'
import { toBacktest } from '../../analysis/pine/strategy'
import type { SavedScript } from '../../analysis/script/library'
import { emptyConfig } from './config'
import type { PanelHost } from './host'
import { fillIssue } from './order/fill-issue'
import { applyFile } from './run-script'
import { newScriptTemplate } from './ScriptImports'
import type { PanelAction, PanelInstance } from './types'

const wasm = readFileSync(new URL('../../../packages/pine-wasm/wasm/pine.wasm', import.meta.url))

describe('新建脚本模板与策略运行自动打开回测', () => {
  it('从策略新建得到带进场、出场、止损、两个可调参数且可直接跑出成交的策略模板', async () => {
    const source = newScriptTemplate('strategy')
    expect(declaresStrategy(source)).toBe(true)
    expect(source).toContain('strategy.entry')
    expect(source).toContain('strategy.close')
    expect(source).toContain('strategy.exit')
    expect(source).toContain('stop=')

    const pine = await loadPine(wasm)
    const series = simBars(SIM_INSTRUMENTS[0], 'H1', { now: Date.UTC(2026, 11, 27), limit: 720 })
    const bars = new Float64Array(series.flatMap((b) => [b.time, b.open, b.high, b.low, b.close, b.volume]))
    const reply = pine.run({ source, bars, intervalMs: 3_600_000, ticker: 'SIM1USDT', tick: 0.01 })
    if (!reply.ok || !reply.strategy) throw new Error(JSON.stringify(reply))

    expect(reply.declaration.kind).toBe('strategy')
    expect(reply.inputs).toHaveLength(2)
    const result = toBacktest(reply.strategy).result
    expect(fillIssue(result)).toBeNull()
    expect(result.trades.filter((trade) => !trade.open).length).toBeGreaterThan(0)
  })

  it('从指标新建仍返回指标模板', () => {
    const source = newScriptTemplate('indicator')
    expect(declaresStrategy(source)).toBe(false)
    expect(source).toContain('indicator("EMA", overlay=true)')
    expect(newScriptTemplate()).toBe(source)
  })

  it('点击运行策略时无论首次添加还是更新图层都自动打开回测报告，指标不打开', () => {
    const makeChart = (layers: PanelInstance['config']['layers']): PanelInstance => ({
      id: 'chart-1',
      kind: 'chart',
      symbol: 'BTCUSDT',
      group: 'A',
      config: { ...emptyConfig(), layers },
    })
    const makeHost = (chart: PanelInstance) => {
      const actions: PanelAction[] = []
      const showScriptPanel = vi.fn(() => ({ ok: true as const }))
      const panelAction = vi.fn((_id: string, action: PanelAction) => {
        actions.push(action)
        return { ok: true as const, id: action.type === 'addLayer' ? 'layer-new' : undefined }
      })
      const host = {
        store: {
          get: () => ({
            workspace: {
              workspaces: [{ id: 'ws-1', layout: { panes: [{ id: 'p-1', widgets: [chart] }] } }],
            },
          }),
        },
        panelAction,
        showScriptPanel,
      } as unknown as PanelHost
      return { host, actions, showScriptPanel }
    }

    const strategyFile: SavedScript = {
      id: 'file-s',
      name: '均线交叉策略',
      language: 'pine',
      script: newScriptTemplate('strategy'),
    }

    // 首次运行（addLayer）应自动打开回测报告
    const first = makeHost(makeChart([]))
    const r1 = applyFile(first.host, 'ws-1', 'chart-1', strategyFile)
    expect(r1.ok).toBe(true)
    expect(first.actions[0]?.type).toBe('addLayer')
    expect(first.showScriptPanel).toHaveBeenCalledWith('chart-1', 'backtest', 'layer-new')

    // 再次运行（layer 更新）也自动打开回测报告
    const second = makeHost(
      makeChart([{ id: 'layer-old', ref: 'pine', scriptId: 'file-s', script: strategyFile.script, hidden: false }]),
    )
    const r2 = applyFile(second.host, 'ws-1', 'chart-1', strategyFile)
    expect(r2.ok).toBe(true)
    expect(second.actions[0]?.type).toBe('layer')
    expect(second.showScriptPanel).toHaveBeenCalledWith('chart-1', 'backtest', 'layer-old')

    // 运行指标不打开回测报告
    const indicatorFile: SavedScript = {
      id: 'file-i',
      name: 'EMA',
      language: 'pine',
      script: newScriptTemplate('indicator'),
    }
    const third = makeHost(makeChart([]))
    const r3 = applyFile(third.host, 'ws-1', 'chart-1', indicatorFile)
    expect(r3.ok).toBe(true)
    expect(third.showScriptPanel).not.toHaveBeenCalled()
  })
})
