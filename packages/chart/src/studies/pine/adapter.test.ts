// SPDX-License-Identifier: AGPL-3.0-only
import type { IndicatorResult } from 'oakscriptjs'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import type { Bar } from '../../model/types'
import { computeStudy, studyDef } from '../registry'
import { pineInputs, pineOutput, type PineModule } from './adapter'
import { loadPineStudies, PINE_CATALOG, PINE_STUDIES } from './index'
import { createLazyPineGroup } from './lazy'

const HOUR = 3_600_000
const wave = (count: number): Bar[] =>
  Array.from({ length: count }, (_, index) => {
    const close = 100 + 10 * Math.sin(index / 9) + index * 0.05
    const open = close + Math.cos(index * 1.7) * 1.5
    return {
      time: Date.UTC(2026, 0, 5) + index * HOUR,
      open,
      high: Math.max(open, close) + 1,
      low: Math.min(open, close) - 1,
      close,
      volume: 1000 + (index % 11) * 50,
    }
  })

describe('搬来的 TradingView 指标', () => {
  beforeAll(loadPineStudies)

  it('目录跟注册表对得上，id 不跟我们自己的撞', () => {
    expect(PINE_CATALOG.map((item) => item.id)).toEqual(PINE_STUDIES.map((study) => study.id))
    for (const item of PINE_CATALOG) expect(studyDef(item.id), item.id).toBe(PINE_STUDIES.find((s) => s.id === item.id))
    expect(PINE_CATALOG.filter((item) => item.kind === 'pattern').length).toBe(45)
    expect(studyDef('supertrend')?.title).toBe('Supertrend')
  })

  it('每个都算得出来：线跟 K 线等长，数据不够时不报错', () => {
    for (const study of PINE_STUDIES)
      for (const data of [wave(300), wave(2)]) {
        const output = computeStudy(study, data)
        for (const plot of output.plots) expect(plot.values, `${study.id}.${plot.key}`).toHaveLength(data.length)
      }
  })

  it('超级趋势：上下两段线，涨跌底色填到隐藏的实体中线', () => {
    const output = computeStudy(studyDef('supertrend')!, wave(200))
    expect(output.plots.map((plot) => plot.title)).toEqual(['Up Trend', 'Down Trend'])
    expect(output.anchors?.map((plot) => plot.key)).toEqual(['plot2'])
    expect(output.bands).toEqual([
      { upper: 'plot2', lower: 'plot0', color: '#08998119' },
      { upper: 'plot2', lower: 'plot1', color: '#F2364519' },
    ])
    // 每根只在一段上有值。
    const [up, down] = output.plots
    for (let index = 20; index < 200; index++)
      expect((up.values[index] === null) !== (down.values[index] === null)).toBe(true)
  })

  it('十字星：在那根下面挂「D」标签，涂那根的底色', () => {
    const data = wave(60)
    data[40] = { ...data[40], open: 100, close: 100, high: 103, low: 97 }
    const output = computeStudy(studyDef('pattern-doji')!, data)
    const shape = output.marks?.shapes?.find((item) => item.index === 40)
    expect(shape).toMatchObject({ position: 'below', shape: 'label', text: 'D' })
    expect(output.backgrounds?.[40]).toBeTruthy()
  })
})

describe('适配层', () => {
  it('参数：数、开关、来源、有选项的字符串照搬；颜色这类不给改', () => {
    expect(
      pineInputs([
        { id: 'len', type: 'int', title: 'Length', defval: 14, min: 1 },
        { id: 'src', type: 'source', title: 'Source', defval: 'hl2' },
        { id: 'on', type: 'bool', title: 'Show', defval: true },
        { id: 'ma', type: 'string', title: 'MA', defval: 'SMA', options: ['SMA', 'EMA'] },
        { id: 'col', type: 'color', title: 'Color', defval: '#fff' },
        { id: 'tf', type: 'timeframe', title: 'TF', defval: '' },
      ]),
    ).toEqual([
      { key: 'len', label: 'Length', type: 'int', default: 14, min: 1, max: 1e9 },
      { key: 'src', label: 'Source', type: 'source', default: 'hl2' },
      { key: 'on', label: 'Show', type: 'bool', default: true },
      {
        key: 'ma',
        label: 'MA',
        type: 'enum',
        default: 'SMA',
        options: [
          ['SMA', 'SMA'],
          ['EMA', 'EMA'],
        ],
      },
    ])
  })

  it('按时间对到 K 线：NaN 是空，画到未来的整条往右挪，水平线之间的填充成区间，transp 折成透明度', () => {
    const data = wave(4)
    const result: IndicatorResult = {
      metadata: { title: 'T', overlay: false },
      plots: {
        a: data.map((bar, index) => ({ time: bar.time, value: index === 0 ? NaN : index })),
        // 往右挪两根：最后两个点在 K 线之后。
        b: data.map((bar, index) => ({ time: bar.time + 2 * HOUR, value: index * 10, color: '#ff0000' })),
      },
      hlines: [],
      fills: [{ plot1: 0, plot2: 'b', options: { color: '#00ff00', transp: 50 } }],
    }
    const module: PineModule = {
      metadata: { title: 'T', overlay: false },
      inputConfig: [],
      plotConfig: [
        { id: 'a', title: 'A', color: '#111111' },
        { id: 'b', title: 'B', color: '#222222', style: 'histogram' },
      ],
      hlineConfig: [
        { id: 'h1', price: 70 },
        { id: 'h2', price: 30, linestyle: 'solid', color: '#333333' },
      ],
      fillConfig: [{ id: 'f', plot1: 'h1', plot2: 'h2', color: '#444444' }],
      calculate: () => result,
    }
    const output = pineOutput(module, data, {})
    expect(output.plots[0]).toMatchObject({ key: 'a', kind: 'line', values: [null, 1, 2, 3] })
    expect(output.plots[1]).toMatchObject({ key: 'b', kind: 'histogram', values: [0, 10, 20, 30], offset: 2 })
    expect(output.plots[1].colors?.[0]).toBe('#ff0000')
    expect(output.levels).toEqual([
      { value: 70, color: '#787b86', dashed: true },
      { value: 30, color: '#333333', dashed: false },
    ])
    expect(output.levelBands).toEqual([{ from: 70, to: 30, color: '#444444' }])
    expect(output.bands).toEqual([{ upper: 'a', lower: 'b', color: '#00ff0080' }])
  })

  it('上游算的时候抛错：不出图，不把错往外抛', () => {
    const module: PineModule = {
      metadata: { title: 'T', overlay: true },
      inputConfig: [],
      plotConfig: [],
      calculate: () => {
        throw new Error('boom')
      },
    }
    expect(pineOutput(module, wave(3), {}).plots).toEqual([])
  })
})

describe('按需加载指标组', () => {
  it('加载前 ready 为 false 并返回空输出，加载后就绪并算出结果', async () => {
    const mock: PineModule = {
      metadata: { title: 'Mock', overlay: false },
      inputConfig: [{ id: 'len', type: 'int', title: 'Len', defval: 5, min: 1 }],
      plotConfig: [{ id: 'a', title: 'A', color: '#111111' }],
      calculate: (bars) => ({
        metadata: { title: 'Mock', overlay: false },
        plots: { a: bars.map((bar) => ({ time: bar.time, value: bar.close })) },
      }),
    }
    const group = createLazyPineGroup<'mock'>(async () => ({ mock }), 'mock')
    const def = group.study({ id: 'mock', title: 'Mock', short: 'MK', overlay: false })
    expect(def.ready?.()).toBe(false)
    expect(def.inputs).toEqual([])
    expect(computeStudy(def, wave(4)).plots).toEqual([])
    await def.load?.()
    expect(def.ready?.()).toBe(true)
    expect(def.inputs).toHaveLength(1)
    expect(computeStudy(def, wave(4)).plots[0]?.values).toHaveLength(4)
  })
})
