// SPDX-License-Identifier: AGPL-3.0-only
import type { PineVisual } from '@katanaview/pine-wasm'
import { describe, expect, it } from 'vite-plus/test'
import { extractPineVisualOutputs } from './pine-outputs'

const baseVisual = (overrides: Partial<PineVisual> = {}): PineVisual => ({
  ok: true,
  declaration: { title: 'Test', short_title: null, overlay: true, precision: null, kind: 'strategy' },
  inputs: [],
  warnings: [],
  bars: 1,
  overlay: true,
  plots: [],
  hlines: [],
  markers: [],
  fills: [],
  backgrounds: [],
  bar_colors: [],
  candles: [],
  lines: [],
  labels: [],
  boxes: [],
  unrendered: { tables: 0, arrows: 0, polylines: 0, linefills: 0 },
  strategy: null,
  requests: [],
  ...overrides,
})

describe('Pine 扫描输出列提取（extractPineVisualOutputs）', () => {
  it('按可见 plot 与 marker 顺序提取，跳过 display.none 与全透明线', () => {
    const visual = baseVisual({
      plots: [
        {
          id: 1,
          title: 'Fast',
          style: 'line',
          color: '#00bcd4ff',
          line_width: 1,
          values: [1],
          colors: [null],
          shown: true,
          hist_base: 0,
          offset: 0,
          force_overlay: false,
        },
        {
          id: 2,
          title: 'Hidden',
          style: 'line',
          color: '#ff0000ff',
          line_width: 1,
          values: [1],
          colors: [null],
          shown: false,
          hist_base: 0,
          offset: 0,
          force_overlay: false,
        },
        {
          id: 3,
          title: 'Transparent',
          style: 'line',
          color: '#ff000000',
          line_width: 1,
          values: [1],
          colors: [null],
          shown: true,
          hist_base: 0,
          offset: 0,
          force_overlay: false,
        },
      ],
      markers: [
        {
          id: 1,
          title: 'Signal',
          shape: 'shape.triangleup',
          location: 'belowbar',
          character: false,
          shown: true,
          force_overlay: false,
          points: [{ bar: 0, price: null, color: '#ff1744ff', text: null, text_color: null }],
        },
      ],
    })
    expect(extractPineVisualOutputs(visual)).toEqual([
      { title: 'Fast', color: '#00bcd4ff' },
      { title: 'Signal', color: '#ff1744ff' },
    ])
  })

  it('无 plot / marker 的策略输出 Position 与 Equity 兜底列', () => {
    const visual = baseVisual({
      strategy: {
        initial_capital: 10_000,
        trades: [],
        closed: 0,
        equity: [10_000],
        open_profit: 0,
        margin: { long: 100, short: 100, declared: false },
        ruin: null,
        rejected: [],
      },
    })
    expect(extractPineVisualOutputs(visual)).toEqual([
      { title: 'Position', color: '#00b8d4' },
      { title: 'Equity', color: '#00c853' },
    ])
  })
})
