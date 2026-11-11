// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it, vi } from 'vite-plus/test'
// 载入就切到源语言（中文），文案函数才取得到字。
import '../../i18n/i18n'
import type { MenuEntry, PanelContext } from '../kit/types'
import { watchlistSpec } from './spec'
import { watchlistSettingsEntries } from './watchlist-settings-entries'

// 齿轮小菜单（TradingView 的 ··· 菜单）：标准行有表格视图、分组、品种显示（各带小标题），没有列；表格视图下多出列；点哪项发对应的动作。

function context(settings: Record<string, unknown>) {
  const dispatch = vi.fn(() => ({ ok: true as const }))
  const toggleSettings = vi.fn()
  const ctx = {
    spec: watchlistSpec,
    instance: { config: { columns: [], settings: {} } },
    settings: { groupBy: 'custom', logo: true, symbolDisplay: 'symbol', ...settings },
    dispatch,
    toggleSettings,
  } as unknown as PanelContext
  return { ctx, dispatch, toggleSettings }
}
const labels = (entries: MenuEntry[]) => entries.map((entry) => (entry.type === 'separator' ? '|' : entry.label))

describe('watchlistSettingsEntries', () => {
  it('标准行：表格视图、分组方式、品种显示各带小标题，没有列；更多设置在最后', () => {
    const { ctx } = context({ layout: 'standard' })
    expect(labels(watchlistSettingsEntries(ctx))).toEqual([
      '表格视图',
      '|',
      '分组方式',
      '分组方式',
      '|',
      '品种显示',
      '图标',
      '品种显示',
      '|',
      '更多设置…',
    ])
  })

  it('表格视图：多出列与品种显示；列勾选发 column 动作，代码 / 名称发 set', () => {
    const { ctx, dispatch, toggleSettings } = context({ layout: 'table' })
    const entries = watchlistSettingsEntries(ctx)
    expect(labels(entries)).toContain('自定义列')
    const volume = entries.find((entry) => entry.type === 'item' && entry.label === '成交额')
    if (volume?.type !== 'item') throw new Error('no volume')
    // 成交额默认没显示：勾上。
    expect(volume.checked).toBe(false)
    volume.onSelect()
    expect(dispatch).toHaveBeenLastCalledWith({ type: 'column', id: 'volume', visible: true })
    const radios = entries.filter((entry) => entry.type === 'radios')
    const display = radios.at(-1)
    if (display?.type !== 'radios') throw new Error('no radios')
    display.onSelect('name')
    expect(dispatch).toHaveBeenLastCalledWith({ type: 'set', key: 'symbolDisplay', value: 'name' })
    const more = entries.at(-1)
    if (more?.type !== 'item') throw new Error('no more')
    more.onSelect()
    expect(toggleSettings).toHaveBeenCalled()
  })

  it('表格视图开关：切换 layout', () => {
    const { ctx, dispatch } = context({ layout: 'standard' })
    const toggle = watchlistSettingsEntries(ctx)[0]
    if (toggle.type !== 'item') throw new Error('no toggle')
    toggle.onSelect()
    expect(dispatch).toHaveBeenLastCalledWith({ type: 'set', key: 'layout', value: 'table' })
  })
})
