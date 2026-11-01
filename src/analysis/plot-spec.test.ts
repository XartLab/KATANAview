// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { i18n } from '../i18n/i18n'
import { renderProblem } from '../i18n/problem'
import { checkPlotSpec } from './plot-spec'
const shown = (problem: Parameters<typeof renderProblem>[0]) => renderProblem(problem, i18n)

const scatter = {
  data: { name: 'rows' },
  mark: 'point',
  encoding: { x: { field: 'change', type: 'quantitative' }, y: { field: 'quoteVolume', type: 'quantitative' } },
}

describe('Plot 规格的白名单', () => {
  it('放行散点、带 transform 与 params 的图层', () => {
    expect(checkPlotSpec(scatter, '/s')).toEqual({ problems: [], dataNames: new Set(['rows']) })
    const layered = {
      data: { name: 'rows' },
      params: [{ name: 'cut', value: 0.01 }],
      transform: [{ filter: 'datum.change > cut' }],
      layer: [
        { mark: 'bar', encoding: { x: { field: 'b', bin: true }, y: { aggregate: 'count' } } },
        { mark: 'rule', encoding: { x: { datum: 0 } } },
      ],
    }
    expect(checkPlotSpec(layered, '/s').problems).toEqual([])
  })

  it('放行 $schema：Agent 写 Vega-Lite 习惯带上，它只声明版本、不加载东西', () => {
    const withSchema = { $schema: 'https://vega.github.io/schema/vega-lite/v6.json', ...scatter }
    expect(checkPlotSpec(withSchema, '/s').problems).toEqual([])
  })

  const rejects: [string, unknown, string][] = [
    ['data.values', { ...scatter, data: { values: [{ a: 1 }] } }, '/s/data/values'],
    ['data.url', { ...scatter, data: { name: 'x', url: 'data.csv' } }, '/s/data/url'],
    ['data.sequence', { ...scatter, data: { sequence: { start: 0, stop: 5 } } }, '/s/data'],
    ['datasets', { ...scatter, datasets: { rows: [] } }, '/s/datasets'],
    ['image 标记', { ...scatter, mark: 'image' }, '/s/mark'],
    ['image 标记（对象写法）', { ...scatter, mark: { type: 'image' } }, '/s/mark'],
    ['白名单外的标记', { ...scatter, mark: 'geoshape' }, '/s/mark'],
    ['href', { ...scatter, encoding: { href: { field: 'u' } } }, '/s/encoding/href'],
    ['usermeta', { ...scatter, usermeta: {} }, '/s/usermeta'],
    ['config', { ...scatter, config: { mark: { color: 'red' } } }, '/s/config'],
    ['选择参数', { ...scatter, params: [{ name: 'b', select: 'interval' }] }, '/s/params/0/select'],
    ['绑定参数', { ...scatter, params: [{ name: 'k', value: 1, bind: { input: 'range' } }] }, '/s/params/0/bind'],
    ['transform 里的白名单外步骤', { ...scatter, transform: [{ lookup: 'k' }] }, '/s/transform/0'],
    [
      '表达式里的白名单外函数',
      { ...scatter, transform: [{ calculate: 'data("x")', as: 'y' }] },
      '/s/transform/0/calculate',
    ],
    [
      '标签表达式里的白名单外函数',
      { ...scatter, encoding: { x: { axis: { labelExpr: 'scale("x", 1)' } } } },
      'labelExpr',
    ],
    ['图层超限', { data: { name: 'rows' }, layer: Array.from({ length: 9 }, () => ({ mark: 'point' })) }, '图层太多'],
    ['尺寸超限', { ...scatter, width: 99999 }, '/s/width'],
    ['没有数据名', { mark: 'point' }, 'data.name'],
  ]
  for (const [name, spec, expected] of rejects)
    it(`拒绝：${name}`, () => {
      const { problems } = checkPlotSpec(spec, '/s')
      expect(problems.length).toBeGreaterThan(0)
      expect(problems.map(shown).join('\n')).toContain(expected)
    })
})
