// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { chartSpec } from '../../chart/spec'
import { emptyConfig, setSetting } from '../config'
import { applyTemplateAction, configForNewPanel, emptyBook, exportTemplate, templateDirty } from './templates'
import type { PanelConfig, TemplateBook } from '../types'

const spec = chartSpec
const set = (config: PanelConfig, key: string, value: unknown) => {
  const next = setSetting(spec, config, key, value)
  if (typeof next === 'string') throw new Error(next)
  return next
}
const act = (book: TemplateBook, config: PanelConfig, action: Parameters<typeof applyTemplateAction>[3]) => {
  const outcome = applyTemplateAction(spec, book, config, action)
  if (typeof outcome === 'string') throw new Error(outcome)
  return outcome
}

describe('模板九动作', () => {
  it('新建 → 改动标脏 → 保存 → 加载还原', () => {
    let config = set(emptyConfig(), 'timeframe', 'H1')
    let { book, config: named } = act(emptyBook(), config, { type: 'template', op: 'add', name: '刮头皮' })
    expect(named.template).toBe('刮头皮')
    config = set(named, 'grid', 'horizontal')
    expect(templateDirty(spec, book, config)).toBe(true)
    ;({ book, config } = act(book, config, { type: 'template', op: 'save' }))
    expect(templateDirty(spec, book, config)).toBe(false)
    const loaded = act(book, emptyConfig(), { type: 'template', op: 'load', name: '刮头皮' }).config
    expect(loaded.settings).toEqual({ timeframe: 'H1', grid: 'horizontal' })
  })

  it('导出再导入无损还原 5 个自定义参数（ATAS 验收 4）', () => {
    let config = emptyConfig()
    for (const [key, value] of [
      ['timeframe', 'H4'],
      ['imbalanceRate', 300],
      ['footprintContent', 'delta'],
      ['upBody', '#00ff00'],
      ['autoScale', false],
    ] as const)
      config = set(config, key, value)
    const { book } = act(emptyBook(), config, { type: 'template', op: 'add', name: '五参数' })
    const json = exportTemplate(spec, book, '五参数')!
    const cleared = act(book, config, { type: 'template', op: 'delete', name: '五参数' })
    const imported = act(cleared.book, cleared.config, { type: 'template', op: 'import', json })
    expect(imported.book.items['五参数'].settings).toEqual(config.settings)
  })

  it('模板带上图上的指标实例（TradingView 的图表模板也包含指标）', () => {
    const config = { ...emptyConfig(), layers: [{ id: 'l-1', ref: 'cvd', hidden: false }] }
    const { book } = act(emptyBook(), config, { type: 'template', op: 'add', name: '带 CVD' })
    expect(act(book, emptyConfig(), { type: 'template', op: 'load', name: '带 CVD' }).config.layers).toEqual([
      { id: 'l-1', ref: 'cvd', hidden: false },
    ])
  })

  it('坏文件导入报错且不新增条目（ATAS 验收 5）', () => {
    const book = emptyBook()
    expect(applyTemplateAction(spec, book, emptyConfig(), { type: 'template', op: 'import', json: 'not json' })).toBe(
      '文件格式不兼容：不是 JSON',
    )
    expect(
      applyTemplateAction(spec, book, emptyConfig(), {
        type: 'template',
        op: 'import',
        json: JSON.stringify({ kind: 'dom', settings: {}, columns: [], toolbar: { hidden: [], order: [] } }),
      }),
    ).toMatch('不是 chart')
    expect(Object.keys(book.items)).toHaveLength(0)
  })

  it('link 只把面板记成在用这个模板，设置不动；没有这个模板报错（#724 撤销删除时接回引用）', () => {
    const { book } = act(emptyBook(), emptyConfig(), { type: 'template', op: 'add', name: '日内' })
    const config = set(emptyConfig(), 'grid', 'both')
    const linked = act(book, config, { type: 'template', op: 'link', name: '日内' })
    expect(linked.book).toBe(book)
    expect(linked.config).toEqual({ ...config, template: '日内' })
    expect(applyTemplateAction(spec, book, config, { type: 'template', op: 'link', name: '没有' })).toBe(
      '没有模板 没有',
    )
  })

  it('默认模板改名后仍是默认，新面板自动套用（ATAS 验收 7）', () => {
    const config = set(emptyConfig(), 'cursor', 'dot')
    let { book } = act(emptyBook(), config, { type: 'template', op: 'add', name: 'A' })
    ;({ book } = act(book, config, { type: 'template', op: 'default', name: 'A' }))
    ;({ book } = act(book, config, { type: 'template', op: 'rename', name: 'A', newName: 'B' }))
    expect(book.defaultName).toBe('B')
    expect(configForNewPanel(spec, book)).toMatchObject({ template: 'B', settings: { cursor: 'dot' } })
  })

  it('删除默认模板同时清掉默认；重置回出厂', () => {
    const config = set(emptyConfig(), 'cursor', 'dot')
    let { book } = act(emptyBook(), config, { type: 'template', op: 'add', name: 'A' })
    ;({ book } = act(book, config, { type: 'template', op: 'default', name: 'A' }))
    const removed = act(book, config, { type: 'template', op: 'delete', name: 'A' })
    expect(removed.book.defaultName).toBeNull()
    expect(act(book, config, { type: 'template', op: 'reset' }).config).toEqual(emptyConfig())
  })
})
