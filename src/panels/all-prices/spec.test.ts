// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { resolveSettings } from '../kit/config'
import { textOf } from '../../i18n/text'
import type { MenuEntry, PanelAction, PanelContext } from '../kit/types'
import { allPricesSpec } from './spec'

describe('All Prices 的面板契约', () => {
  it('六列照 ATAS 的顺序，价格是固定列', () => {
    expect(allPricesSpec.columns?.map((column) => textOf(column.label))).toEqual([
      '价格',
      '成交量',
      '笔数',
      '主动卖',
      '主动买',
      'Delta',
    ])
    expect(allPricesSpec.columns?.[0].fixed).toBe(true)
  })

  it('默认今天、价位自动、按价格从高到低；设置窗先时段与档位，再是表格共用的外观', () => {
    expect(resolveSettings(allPricesSpec, {})).toMatchObject({
      period: 'today',
      grouping: 0,
      sort: 'price',
      sortDescending: true,
      fontSize: 12,
      rowHeight: 20,
    })
    expect(allPricesSpec.tabs.map(([id]) => id)).toEqual(['data', 'colors', 'text', 'numbers'])
    for (const [id] of allPricesSpec.tabs) expect(allPricesSpec.fields.some((field) => field.tab === id)).toBe(true)
    // 排序点列头改，不进设置窗。
    expect(allPricesSpec.fields.filter((field) => field.tab === 'view').map((field) => field.key)).toEqual([
      'sort',
      'sortDescending',
    ])
  })

  it('时段下拉：六个预设直接切；「自定义…」切到自定义并打开时段那一节', () => {
    const actions: PanelAction[] = []
    const opened: (string | undefined)[] = []
    const ctx = {
      settings: resolveSettings(allPricesSpec, {}),
      dispatch: (action: PanelAction) => {
        actions.push(action)
        return { ok: true }
      },
      openSettings: (target?: string) => {
        opened.push(target)
      },
    } as unknown as PanelContext
    const menu = allPricesSpec.tools!.find((tool) => tool.id === 'period')!.menu!(ctx) as Extract<
      MenuEntry,
      { type: 'submenu' }
    >
    const items = menu.entries.filter((entry): entry is Extract<MenuEntry, { type: 'item' }> => entry.type === 'item')
    expect(items.map((item) => [item.label, item.checked])).toEqual([
      ['今天', true],
      ['本周', false],
      ['本月', false],
      ['昨天', false],
      ['上周', false],
      ['上月', false],
      ['自定义…', false],
    ])
    items[3].onSelect()
    items[6].onSelect()
    expect(actions).toEqual([
      { type: 'set', key: 'period', value: 'yesterday' },
      { type: 'set', key: 'period', value: 'custom' },
    ])
    expect(opened).toEqual(['data'])
  })
})
