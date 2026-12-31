// SPDX-License-Identifier: AGPL-3.0-only
import type { PineVisual } from '@katanaview/pine-wasm'
import { describe, expect, it } from 'vite-plus/test'
import { toStudyOutput, transparent } from './translate'

const base = (patch: Partial<PineVisual>): PineVisual => ({
  ok: true,
  declaration: { title: 'T', short_title: null, overlay: false, precision: null, kind: 'indicator' },
  inputs: [],
  warnings: [],
  bars: 5,
  overlay: false,
  plots: [],
  hlines: [],
  markers: [],
  fills: [],
  backgrounds: [],
  bar_colors: [],
  candles: [],
  unrendered: { lines: 0, labels: 0, boxes: 0, tables: 0, arrows: 0, polylines: 0, linefills: 0 },
  strategy: null,
  requests: [],
  ...patch,
})

const plot = (id: number, title: string, patch = {}) => ({
  id,
  title,
  style: 'line' as const,
  color: '#2962ffff',
  line_width: 2,
  values: [1, 2, null, 4, 5],
  colors: ['#2962ffff', '#2962ffff', null, '#2962ffff', '#2962ffff'],
  shown: true,
  hist_base: 0,
  offset: 0,
  force_overlay: false,
  ...patch,
})

describe('Pine 输出 → 图表指标输出', () => {
  it('plot：线型、颜色、宽度、没有值的根；颜色一直没变就不带逐根颜色', () => {
    const output = toStudyOutput(base({ plots: [plot(3, '线'), plot(4, '柱', { style: 'columns' })] }), 5)
    expect(output.plots).toEqual([
      expect.objectContaining({
        key: 'p3',
        title: '线',
        kind: 'line',
        color: '#2962ffff',
        width: 2,
        values: [1, 2, null, 4, 5],
      }),
      expect.objectContaining({ key: 'p4', kind: 'columns' }),
    ])
    expect(output.plots[0].colors).toBeUndefined()
  })

  it('逐根变色：带 colors；这一根的颜色全透明就当没有值', () => {
    const colors = ['#00ff00ff', '#ff0000ff', null, '#ff000000', '#00ff00ff']
    const output = toStudyOutput(base({ plots: [plot(1, 'x', { colors })] }), 5)
    expect(output.plots[0].colors).toEqual(['#00ff00ff', '#ff0000ff', null, null, '#00ff00ff'])
    expect(output.plots[0].values).toEqual([1, 2, null, null, 5])
  })

  it('offset 原样交给图表（往后挪出最后一根的部分画到未来）', () => {
    expect(toStudyOutput(base({ plots: [plot(1, 'x', { offset: 26 })] }), 5).plots[0].offset).toBe(26)
  })

  it('图上的 K 线比引擎算的多了（新来的一根）：补 null；少了：截掉', () => {
    const output = toStudyOutput(base({ plots: [plot(1, 'x')] }), 7)
    expect(output.plots[0].values).toEqual([1, 2, null, 4, 5, null, null])
    expect(toStudyOutput(base({ plots: [plot(1, 'x')] }), 3).plots[0].values).toEqual([1, 2, null])
  })

  it('display.none 的线不画，只作填充的边；填充取最后一根有色的颜色，边缺了不画', () => {
    const hidden = plot(2, '边', { shown: false })
    const output = toStudyOutput(
      base({
        plots: [plot(1, '上'), hidden],
        fills: [
          { id: 9, plot_a: 1, plot_b: 2, title: null, colors: ['#ff000020', '#00ff0020', null], gradient: false },
          { id: 10, plot_a: 1, plot_b: 77, title: null, colors: ['#ff000020'], gradient: false },
        ],
      }),
      5,
    )
    expect(output.plots.map((item) => item.key)).toEqual(['p1'])
    expect(output.bands).toEqual([{ upper: 'p1', lower: 'p2', color: '#00ff0020' }])
    expect(output.anchors?.map((item) => item.key)).toEqual(['p2'])
  })

  it('水平线：实线与虚线；全透明的不画', () => {
    const output = toStudyOutput(
      base({
        hlines: [
          { id: 1, value: 70, color: '#787b86ff', title: null, style: 'dashed' },
          { id: 2, value: 0, color: '#ffffffff', title: null, style: 'solid' },
          { id: 3, value: 5, color: '#ffffff00', title: null, style: 'solid' },
        ],
      }),
      5,
    )
    expect(output.levels).toEqual([
      { value: 70, color: '#787b86ff', dashed: true },
      { value: 0, color: '#ffffffff' },
    ])
  })

  it('标记：叠加指标画在 K 线上方 / 下方 / 价位处；副图指标的不画（形状只画在主图）', () => {
    const marker = (location: 'abovebar' | 'belowbar' | 'absolute') => ({
      id: 1,
      title: null,
      shape: 'shape.triangleup',
      location,
      character: false,
      shown: true,
      force_overlay: false,
      points: [{ bar: 1, price: 12.5, color: '#00ff00ff', text: '多', text_color: null }],
    })
    const shapes = (overlay: boolean, location: 'abovebar' | 'belowbar' | 'absolute') =>
      toStudyOutput(base({ overlay, markers: [marker(location)] }), 5).marks?.shapes
    expect(shapes(true, 'abovebar')).toEqual([
      { index: 1, shape: 'triangle-up', color: '#00ff00ff', text: '多', position: 'above' },
    ])
    expect(shapes(true, 'belowbar')?.[0].position).toBe('below')
    expect(shapes(true, 'absolute')?.[0]).toMatchObject({ position: 'price', price: 12.5 })
    expect(shapes(false, 'abovebar')).toBeUndefined()
  })

  it('背景色与 K 线着色：按根写，透明的不盖；全空不带这一项', () => {
    const output = toStudyOutput(
      base({
        backgrounds: [{ title: null, colors: [null, '#00ff0020', '#00000000', null, null] }],
        bar_colors: [{ title: null, colors: ['#2962ffff', null, null, null, null] }],
      }),
      5,
    )
    expect(output.backgrounds).toEqual([null, '#00ff0020', null, null, null])
    expect(output.marks?.barColors).toEqual(['#2962ffff', null, null, null, null])
    const empty = toStudyOutput(base({ backgrounds: [{ title: null, colors: [null, null] }] }), 5)
    expect(empty.backgrounds).toBeUndefined()
    expect(empty.marks).toBeUndefined()
  })

  it('蜡烛：plotcandle 画成蜡烛，没算的根不画', () => {
    const output = toStudyOutput(
      base({
        candles: [
          {
            id: 1,
            title: 'C',
            bar_style: false,
            shown: true,
            bars: [[1, 3, 0, 2, '#00ff00ff'], null, [2, 4, 1, 3, null]],
          },
        ],
      }),
      3,
    )
    const candles = output.plots[0]
    expect(candles).toMatchObject({ kind: 'candles', values: [2, null, 3] })
    expect(candles.ohlc).toEqual({ open: [1, null, 2], high: [3, null, 4], low: [0, null, 1] })
  })

  it('transparent：alpha 为 00 或没有颜色', () => {
    expect(transparent('#ffffff00')).toBe(true)
    expect(transparent(null)).toBe(true)
    expect(transparent('#ffffff01')).toBe(false)
  })

  it('force_overlay：副图指标的 plot、candle、marker、label、table 保留 forceOverlay 标记（#3731）', () => {
    const output = toStudyOutput(
      base({
        overlay: false,
        plots: [plot(1, 'RSI', { force_overlay: false }), plot(2, 'EMA', { force_overlay: true })],
        candles: [
          {
            id: 3,
            title: 'FC',
            bar_style: false,
            shown: true,
            force_overlay: true,
            bars: [[10, 12, 9, 11, '#00ff00ff'], null, null, null, null],
          },
        ],
        markers: [
          {
            id: 4,
            title: null,
            shape: 'shape.triangleup',
            location: 'belowbar',
            character: false,
            shown: true,
            force_overlay: true,
            points: [{ bar: 2, price: null, color: '#00ff00ff', text: 'F', text_color: null }],
          },
        ],
        labels: [
          {
            id: 1,
            x: 4,
            y: 112.5,
            yloc: 'price',
            time_anchored: false,
            text: 'High',
            color: '#2196f3ff',
            text_color: '#ffffffff',
            style: 'label.style_label_down',
            size: 'normal',
            text_align: 'center',
            tooltip: 'Last high',
            force_overlay: true,
          },
          {
            id: 2,
            x: 3,
            y: 65,
            yloc: 'price',
            time_anchored: false,
            text: 'Pane',
            color: '#ffffff00',
            text_color: '#ffffffff',
            style: 'label.style_none',
            size: 'small',
            text_align: 'left',
            tooltip: null,
            force_overlay: false,
          },
          {
            id: 3,
            x: 2,
            y: null,
            yloc: 'price',
            time_anchored: false,
            text: 'Invalid',
            color: '#2196f3ff',
            text_color: '#ffffffff',
            style: 'label.style_label_up',
            size: 'normal',
            text_align: 'center',
            tooltip: null,
            force_overlay: true,
          },
        ],
        tables: [
          {
            id: 1,
            position: 'position.top_right',
            columns: 2,
            rows: 2,
            background_color: '#00000000',
            border_color: '#444444ff',
            border_width: 1,
            frame_color: '#888888ff',
            frame_width: 2,
            force_overlay: true,
            cells: [
              {
                column: 0,
                row: 0,
                text: 'Last',
                text_color: '#ffffffff',
                background_color: '#2196f3ff',
                text_size: 'normal',
                column_span: 2,
                row_span: 1,
                text_horizontal_align: 'center',
                text_vertical_align: 'center',
                width: null,
                height: null,
                tooltip: 'Status',
              },
              {
                column: 0,
                row: 1,
                text: 'Clear',
                text_color: '#ffffffff',
                background_color: '#00000000',
                text_size: 'small',
                column_span: 1,
                row_span: 1,
                text_horizontal_align: 'left',
                text_vertical_align: 'top',
                width: 20,
                height: 10,
                tooltip: null,
              },
            ],
          },
        ],
      }),
      5,
    )
    expect(output.plots[0].forceOverlay).toBeUndefined()
    expect(output.plots[1].forceOverlay).toBe(true)
    expect(output.plots[2]).toMatchObject({ kind: 'candles', forceOverlay: true })
    expect(output.marks?.shapes).toEqual([
      { index: 2, shape: 'triangle-up', color: '#00ff00ff', text: 'F', position: 'below' },
    ])
    expect(output.labels).toEqual([
      {
        id: 'l1',
        index: 4,
        y: 112.5,
        yloc: 'price',
        text: 'High',
        color: '#2196f3ff',
        textColor: '#ffffffff',
        style: 'label_down',
        size: 'normal',
        textAlign: 'center',
        tooltip: 'Last high',
        forceOverlay: true,
      },
      {
        id: 'l2',
        index: 3,
        y: 65,
        yloc: 'price',
        text: 'Pane',
        color: null,
        textColor: '#ffffffff',
        style: 'none',
        size: 'small',
        textAlign: 'left',
      },
    ])
    expect(output.tables).toEqual([
      {
        id: 't1',
        position: 'top_right',
        columns: 2,
        rows: 2,
        backgroundColor: null,
        borderColor: '#444444ff',
        borderWidth: 1,
        frameColor: '#888888ff',
        frameWidth: 2,
        forceOverlay: true,
        cells: [
          {
            column: 0,
            row: 0,
            text: 'Last',
            textColor: '#ffffffff',
            backgroundColor: '#2196f3ff',
            textSize: 'normal',
            columnSpan: 2,
            textHAlign: 'center',
            textVAlign: 'center',
            tooltip: 'Status',
          },
          {
            column: 0,
            row: 1,
            text: 'Clear',
            textColor: '#ffffffff',
            backgroundColor: null,
            textSize: 'small',
            textHAlign: 'left',
            textVAlign: 'top',
            width: 20,
            height: 10,
          },
        ],
      },
    ])
  })

  it('旧版 wasm 省略 labels 与 tables 字段时向后兼容，不抛错', () => {
    const output = toStudyOutput(base({ plots: [plot(1, 'RSI')] }), 5)
    expect(output.labels).toBeUndefined()
    expect(output.tables).toBeUndefined()
  })
})
