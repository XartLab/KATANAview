// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { resolveSettings } from '../kit/config'
import type { MenuEntry, PanelAction, PanelContext } from '../kit/types'
import { bookDeltaSpec } from './spec'

describe('订单簿 Delta 的面板契约', () => {
  it('默认 1 小时、按币、价位自动；设置都在「显示」一节', () => {
    expect(resolveSettings(bookDeltaSpec, {})).toEqual({
      period: '1h',
      units: 'base',
      grouping: 0,
      deltaScope: 'shared',
      deltaUpColor: '#de8567',
      deltaDownColor: '#dbdbdb',
    })
    expect(bookDeltaSpec.tabs.map(([id]) => id)).toEqual(['display'])
  })

  it('工具条照市场深度，多一个时段下拉：五个时段直接切', () => {
    expect(bookDeltaSpec.tools?.map((tool) => tool.id)).toEqual([
      'group',
      'symbol',
      'center',
      'period',
      'grouping',
      'units',
      'templates',
      'settings',
    ])
    const actions: PanelAction[] = []
    const ctx = {
      settings: resolveSettings(bookDeltaSpec, {}),
      dispatch: (action: PanelAction) => {
        actions.push(action)
        return { ok: true }
      },
    } as unknown as PanelContext
    const menu = bookDeltaSpec.tools!.find((tool) => tool.id === 'period')!.menu!(ctx) as Extract<
      MenuEntry,
      { type: 'submenu' }
    >
    const items = menu.entries.filter((entry): entry is Extract<MenuEntry, { type: 'item' }> => entry.type === 'item')
    expect(items.map((item) => [item.label, item.checked])).toEqual([
      ['5 分钟', false],
      ['1 小时', true],
      ['4 小时', false],
      ['12 小时', false],
      ['1 天', false],
    ])
    items[4].onSelect()
    expect(actions).toEqual([{ type: 'set', key: 'period', value: '1d' }])
  })
})
