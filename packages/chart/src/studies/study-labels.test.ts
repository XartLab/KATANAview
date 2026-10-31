// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { studyDef } from './registry'
import type { Plot } from './types'
import { studyInputList, studyLabelId, studyPlotTitle, studyShortName } from './study-labels'

const def = studyDef('big-trades')!

describe('指标文字的本地化', () => {
  it('id 是 study.<指标>.… 加稳定的键', () => {
    expect(studyLabelId.input('rsi', 'length')).toBe('study.rsi.input.length')
    expect(studyLabelId.option('big-trades', 'mode', 'cumulative')).toBe(
      'study.big-trades.input.mode.option.cumulative',
    )
    expect(studyLabelId.plot('macd', 'hist')).toBe('study.macd.plot.hist')
    expect(studyLabelId.short('volume')).toBe('study.volume.short')
  })

  it('指标定义里只有英文默认', () => {
    expect(def.inputs.find((input) => input.key === 'minSize')?.label).toBe('Min bubble size')
    expect(def.short).toBe('Big Trades')
  })

  it('宿主给了就用宿主的，没给的留英文默认；不给回调时原样返回', () => {
    const labels = (id: string) =>
      ({
        'study.big-trades.input.minSize': '最小气泡直径',
        'study.big-trades.input.mode.option.cumulative': '合并',
        'study.big-trades.short': '大单',
      })[id]
    const list = studyInputList(labels, def)
    expect(list.find((input) => input.key === 'minSize')?.label).toBe('最小气泡直径')
    expect(list.find((input) => input.key === 'maxSize')?.label).toBe('Max bubble size')
    const mode = list.find((input) => input.key === 'mode')
    expect(mode?.type === 'enum' && mode.options.map(([, text]) => text)).toEqual([
      'Separate (buys and sells apart)',
      '合并',
    ])
    expect(studyShortName(labels, def)).toBe('大单')
    expect(studyInputList(null, def)).toBe(def.inputs)
    expect(studyShortName(undefined, def)).toBe('Big Trades')
  })

  it('线名里随参数变的值随 id 交给宿主填占位符；宿主没给就是写好的英文', () => {
    const plot: Plot = {
      key: 'short1',
      title: 'Short 3',
      kind: 'line',
      values: [],
      color: '#000',
      titleValues: { n: 3 },
    }
    const labels = (id: string, values?: Readonly<Record<string, string | number>>) =>
      id === 'study.gmma.plot.short1' ? `短期 ${values?.n}` : undefined
    expect(studyPlotTitle(labels, 'gmma', plot)).toBe('短期 3')
    expect(studyPlotTitle(() => undefined, 'gmma', plot)).toBe('Short 3')
  })
})
