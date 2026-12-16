// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it, vi } from 'vite-plus/test'
import { objectTreeHandlers, publishChartObjects, type ChartObjectRow } from './chart-objects'

const row = (section: ChartObjectRow['section'], extra: Partial<ChartObjectRow> = {}): ChartObjectRow => ({
  id: 'x',
  section,
  name: 'x',
  hidden: false,
  locked: false,
  ...extra,
})

describe('对象树的动作', () => {
  it('指标与比较品种走图层动作，绘图走图表登记的回调', () => {
    const layer = vi.fn()
    const groups = {
      select: vi.fn(),
      patch: vi.fn(),
      remove: vi.fn(),
      rename: vi.fn(),
      dissolve: vi.fn(),
      canRemove: () => true,
    }
    const drawings = { patch: vi.fn(), remove: vi.fn(), select: vi.fn(), groups }
    const on = objectTreeHandlers(layer, drawings)
    on.onHidden(row('indicator'))
    on.onRemove(row('compare'))
    expect(layer.mock.calls).toEqual([
      [{ type: 'layer', id: 'x', hidden: true }],
      [{ type: 'layer', id: 'x', remove: true }],
    ])
    on.onHidden(row('drawing', { hidden: true }))
    on.onLocked(row('drawing'))
    on.onRemove(row('drawing'))
    on.onSelect(row('drawing'))
    expect(drawings.patch.mock.calls).toEqual([
      ['x', { hidden: false }],
      ['x', { locked: true }],
    ])
    expect(drawings.remove).toHaveBeenCalledWith('x')
    expect(drawings.select).toHaveBeenCalledWith('x')
    expect(layer).toHaveBeenCalledTimes(2)
    // 分组的动作原样交给图表登记的分组回调。
    expect(on.groups).toBe(groups)
  })

  it('撤掉没登记过的图不出错', () => {
    expect(() => publishChartObjects('missing', null)).not.toThrow()
  })
})
