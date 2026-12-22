// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { specFor } from '../registry'
import { emptyConfig, resolveSettings, setSetting, updateColumn } from '../kit/config'
import { applyTemplateAction, emptyBook } from '../kit/settings/templates'
import type { PanelConfig, PanelContext, TemplateBook } from '../kit/types'
import { settingsObjects } from '../kit/settings/settings-model'
import { domContext } from './book-views'

const spec = specFor('orderBook')
const preset = (name: string, config = emptyConfig(), book: TemplateBook = emptyBook()) => {
  const result = applyTemplateAction(spec, book, config, { type: 'template', op: 'preset', name })
  if (typeof result === 'string') throw new Error(result)
  return result
}
const context = (config: PanelConfig) =>
  domContext(
    { instance: { config }, spec, settings: resolveSettings(spec, config.settings) } as PanelContext,
    specFor('dom'),
  )
const visible = (config: PanelConfig) => config.columns.filter((c) => c.visible).map((c) => c.id)
describe('订单簿中的三个视图', () => {
  it('每个视图只列出自己的设置，列预设不动另一个视图，也不能开启交易', () => {
    const config = { ...emptyConfig(), settings: { view: 'dom', notes: '100=示例' } }
    const tabs = (view: string) =>
      settingsObjects(spec, { ...config, settings: { view } }, () => '')[0].tabs.map((t) => t.id)
    expect(tabs('dom')).toEqual(['dom', 'columns', 'domColors', 'signals', 'l3', 'trades'])
    expect(tabs('delta')).toEqual(['delta'])
    expect(tabs('book')).toEqual(['display', 'columns', 'colors', 'flow'])
    const custom = updateColumn(spec.columns, config, 'price', { width: 154 })
    if (typeof custom === 'string') throw new Error(custom)
    const changed = preset('DOM / compact', custom).config
    expect(visible(context(changed).instance.config)).toEqual(['bids', 'price', 'asks', 'total'])
    expect(changed.columns.find((c) => c.id === 'price')).toMatchObject({ width: 154, visible: true })
    expect(context(changed).settings.tradeBar).toBe(false)
    expect(context(preset('DOM / signals', changed).config).settings.sessionVap).toBe(true)
    expect(preset('KATANA', custom).config.settings.deltaScope).toBe('range')
  })
  it('一个面板共享档距和单位；切换视图不改列宽、模板、挂撤统计或交易开关', () => {
    const customized = updateColumn(spec.columns, emptyConfig(), 'dom_bids', { width: 132 })
    if (typeof customized === 'string') throw new Error(customized)
    const initial = { ...customized, settings: { grouping: 50, units: 'usd', pullWindow: '30', rowHeight: 27 } }
    for (const view of ['book', 'delta', 'dom']) {
      const next = setSetting(spec, initial, 'view', view)
      if (typeof next === 'string') throw new Error(next)
      expect(next.columns).toEqual(initial.columns)
      expect(spec.columnInView?.('dom_asks', next)).toBe(view === 'dom')
      expect(spec.columnInView?.('size', next)).toBe(view === 'book')
      expect(next.settings).toMatchObject(initial.settings)
      const dom = context(next)
      expect(dom.settings).toMatchObject({ grouping: 50, units: 'usd', rowHeight: 20, tradeBar: false })
      expect(dom.instance.config.columns.find((c) => c.id === 'bids')?.width).toBe(132)
      expect(visible(dom.instance.config)).toEqual(['bids', 'price', 'asks'])
    }
  })
  it('样式预设只写参数和列，保留自存模板，完整切回三列且不打开交易', () => {
    const base = { ...emptyConfig(), settings: { view: 'dom', notes: '100=测试' } }
    const custom = applyTemplateAction(spec, emptyBook(), base, { type: 'template', op: 'add', name: '自用' })
    if (typeof custom === 'string') throw new Error(custom)
    const classic = preset('KATANA', custom.config, custom.book)
    expect(visible(context(classic.config).instance.config)).toEqual([
      'bids',
      'buys',
      'price',
      'sells',
      'asks',
      'delta',
      'mine',
    ])
    expect(context(classic.config).settings.tradeBar).toBe(false)
    const next = preset('OpenMarket', classic.config, classic.book)
    expect(next.config.settings).toEqual(base.settings)
    expect(next.book.items['自用']).toEqual(custom.book.items['自用'])
    expect(next.config.template).toBeNull()
    expect(visible(next.config)).toEqual(['price', 'size', 'total', 'dom_bids', 'dom_price', 'dom_asks'])
    const changed = setSetting(spec, next.config, 'rowHeight', 31)
    expect(changed).toMatchObject({ settings: { rowHeight: 31 } })
    expect(new Set(spec.fields.map((f) => f.key)).size).toEqual(spec.fields.length)
  })
})
