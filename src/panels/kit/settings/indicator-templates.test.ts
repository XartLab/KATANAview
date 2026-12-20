// SPDX-License-Identifier: AGPL-3.0-only
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale } from '../../../i18n/i18n'
import {
  applyIndicatorTemplate,
  decodeIndicatorTemplates,
  MAX_INDICATOR_TEMPLATES,
  saveIndicatorTemplate,
  templateLayers,
} from './indicator-templates'
import type { PanelConfig } from '../types'

beforeAll(() => activateLocale('zh-CN'))

const isIndicator = (ref: string) => ref !== 'compare'
const config = (layers: PanelConfig['layers']): PanelConfig => ({
  settings: {},
  columns: [],
  toolbar: { hidden: [], order: [] },
  layers,
  template: null,
})

describe('指标模板', () => {
  it('存的是指标与参数、显隐、折叠，不存 id 和比较品种', () => {
    expect(
      templateLayers(
        [
          { id: 'a', ref: 'bollinger', hidden: true, params: { length: 30 } },
          { id: 'b', ref: 'compare', hidden: false, params: { symbol: 'X' } },
          { id: 'c', ref: 'rsi', hidden: false, collapsed: true },
        ],
        isIndicator,
      ),
    ).toEqual([
      { ref: 'bollinger', hidden: true, params: { length: 30 } },
      { ref: 'rsi', hidden: false, collapsed: true },
    ])
  })

  it('同名替换、新名加在后面；空名、没有指标、满了都回原因', () => {
    const one = saveIndicatorTemplate([], 'A', [{ ref: 'rsi', hidden: false }])
    expect(one).toEqual([{ name: 'A', layers: [{ ref: 'rsi', hidden: false }] }])
    const replaced = saveIndicatorTemplate(one as never, 'A', [{ ref: 'macd', hidden: false }])
    expect(replaced).toEqual([{ name: 'A', layers: [{ ref: 'macd', hidden: false }] }])
    expect(saveIndicatorTemplate([], '  ', [{ ref: 'rsi', hidden: false }])).toBe('给模板起个名字')
    expect(saveIndicatorTemplate([], 'A', [])).toBe('图上没有指标，没什么可存的')
    const full = Array.from({ length: MAX_INDICATOR_TEMPLATES }, (_, index) => ({
      name: `t${index}`,
      layers: [{ ref: 'rsi', hidden: false }],
    }))
    expect(typeof saveIndicatorTemplate(full, 'new', [{ ref: 'rsi', hidden: false }])).toBe('string')
  })

  it('套用：换掉原有指标，留下比较品种，新图层发新 id、带上显隐与参数', () => {
    let n = 0
    const next = applyIndicatorTemplate(
      config([
        { id: 'old', ref: 'macd', hidden: false },
        { id: 'cmp', ref: 'compare', hidden: false, params: { symbol: 'X' } },
      ]),
      {
        name: 'A',
        layers: [
          { ref: 'bollinger', hidden: true, params: { length: 30 } },
          { ref: 'rsi', hidden: false, collapsed: true },
        ],
      },
      isIndicator,
      () => `n${++n}`,
    )
    expect(typeof next === 'string' ? next : next.layers).toEqual([
      { id: 'cmp', ref: 'compare', hidden: false, params: { symbol: 'X' } },
      { id: 'n1', ref: 'bollinger', hidden: true, params: { length: 30 } },
      { id: 'n2', ref: 'rsi', hidden: false, collapsed: true },
    ])
  })

  it('读回偏好：形状不对的丢掉，同名留第一个', () => {
    expect(
      decodeIndicatorTemplates([
        { name: 'A', layers: [{ ref: 'rsi', hidden: false }] },
        { name: 'A', layers: [{ ref: 'macd' }] },
        { name: '', layers: [{ ref: 'rsi' }] },
        { name: 'B', layers: [] },
        { name: 'C', layers: [{ ref: 'rsi', params: { length: [1] } }] },
        { name: 'D', layers: [{ ref: 'macd', hidden: 'yes' }] },
        'junk',
      ]),
    ).toEqual([
      { name: 'A', layers: [{ ref: 'rsi', hidden: false }] },
      { name: 'D', layers: [{ ref: 'macd', hidden: false }] },
    ])
    expect(decodeIndicatorTemplates(null)).toEqual([])
  })
})
