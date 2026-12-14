// SPDX-License-Identifier: AGPL-3.0-only
import { afterAll, beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale } from '../../i18n/i18n'
import { textOf } from '../../i18n/text'
import { resolveColumns, resolveSettings } from '../kit/config'
import type { MenuEntry, PanelAction, PanelContext, ShellDialog } from '../kit/types'
import { filterEntries } from './watchlist-filters'
import { watchlistSpec } from './spec'

const items = (entries: readonly MenuEntry[]) =>
  entries.filter((entry): entry is Extract<MenuEntry, { type: 'item' }> => entry.type === 'item')

function fakeCtx(settings: Record<string, string> = {}) {
  const actions: PanelAction[] = []
  const dialogs: ShellDialog[] = []
  const ctx = {
    settings: resolveSettings(watchlistSpec, settings),
    dispatch: (action: PanelAction) => {
      actions.push(action)
      return { ok: true }
    },
    openDialog: (dialog: ShellDialog) => {
      dialogs.push(dialog)
    },
  } as unknown as PanelContext
  return { ctx, actions, dialogs }
}

describe('自选的面板契约', () => {
  it('默认列照 TradingView 自选（#1098）：品种（固定）、最新价、涨跌、涨跌%；成交额、持仓量、资金费率可选，默认不显示', () => {
    const columns = resolveColumns(watchlistSpec.columns, [])
    expect(columns.map((column) => [column.id, column.visible])).toEqual([
      ['symbol', true],
      ['price', true],
      ['changeAbs', true],
      ['change', true],
      ['volume', false],
      ['oi', false],
      ['funding', false],
    ])
    expect(watchlistSpec.columns?.[0].fixed).toBe(true)
  })

  it('默认宽松行距、不筛选；设置窗只有表格一节，列表与筛选在工具条上改', () => {
    expect(resolveSettings(watchlistSpec, {})).toEqual({
      density: 'comfortable',
      layout: 'table',
      rowMode: 'normal',
      logo: true,
      symbolText: 'code',
      groupBy: 'custom',
      summary: true,
      summaryStat: 'avg',
      list: '',
      search: false,
      assetClass: 'all',
      venue: 'all',
      product: 'all',
      hot: '',
      hotVenues: '',
    })
    expect(watchlistSpec.tabs.map(([id]) => id)).toEqual(['table'])
    expect(watchlistSpec.fields.filter((field) => field.tab === 'view').map((field) => field.key)).toEqual([
      'summaryStat',
      'list',
      'search',
      'assetClass',
      'venue',
      'hot',
      'hotVenues',
      'product',
    ])
  })

  it('工具条收成一行（#1098）：联动、列表名、添加；搜索、热门榜、三个筛选只在「⋮」菜单里；列表与联动不能隐藏', () => {
    expect(watchlistSpec.tools?.map((tool) => tool.id)).toEqual([
      'group',
      'list',
      'search',
      'hot',
      'assetClass',
      'venue',
      'product',
      'tableView',
      'groupBy',
      'columns',
      'symbolDisplay',
      'add',
    ])
    expect(watchlistSpec.tools?.filter((tool) => tool.menuOnly).map((tool) => tool.id)).toEqual([
      'search',
      'hot',
      'assetClass',
      'venue',
      'product',
      'tableView',
      'groupBy',
      'columns',
      'symbolDisplay',
    ])
    expect(watchlistSpec.tools?.filter((tool) => tool.keep).map((tool) => tool.id)).toEqual(['group', 'list'])
  })

  it('「添加品种」打开品种搜索的加入模式，带上这个面板的列表', () => {
    const { ctx, dialogs } = fakeCtx({ list: 'w-main' })
    const entry = watchlistSpec.tools!.find((tool) => tool.id === 'add')!.menu!(ctx) as Extract<
      MenuEntry,
      { type: 'item' }
    >
    entry.onSelect()
    expect(dialogs).toEqual([{ type: 'instruments', mode: 'watchlist', list: 'w-main' }])
  })

  it('筛选 chip：选项是列表里有的；正选着的那一项不在了也留着；选「全部」是不限', () => {
    const { ctx, actions } = fakeCtx({ product: 'future' })
    const entries = items(filterEntries(ctx, 'product', ['perp', 'spot']))
    expect(entries.map((entry) => [entry.label, entry.checked])).toEqual([
      ['全部类型', false],
      ['永续', false],
      ['现货', false],
      ['期货', true],
    ])
    entries[1].onSelect()
    entries[0].onSelect()
    expect(actions).toEqual([
      { type: 'set', key: 'product', value: 'perp' },
      { type: 'set', key: 'product', value: 'all' },
    ])
    // 品种目录还没到（不知道有哪些）：列全部。
    expect(items(filterEntries(fakeCtx().ctx, 'product', null)).map((entry) => entry.label)).toEqual([
      '全部类型',
      '现货',
      '永续',
      '期货',
      '期权',
    ])
  })

  it('「热门榜」在工具条上打开对话框；显示着热门榜时筛选和添加品种不出现（榜是只读的）', () => {
    const { ctx } = fakeCtx()
    const opened: string[] = []
    ;(ctx as { openPanelDialog: (name: string) => void }).openPanelDialog = (name) => opened.push(name)
    const entry = watchlistSpec.tools!.find((tool) => tool.id === 'hot')!.menu!(ctx) as Extract<
      MenuEntry,
      { type: 'item' }
    >
    entry.onSelect()
    expect(opened).toEqual(['hot'])
    expect(Object.keys(watchlistSpec.dialogs ?? {})).toEqual(['lists', 'symbolNote', 'hot', 'sectionDelete'])
    const available = (id: string, settings: Record<string, string>) =>
      watchlistSpec.tools!.find((tool) => tool.id === id)!.available?.(fakeCtx(settings).ctx) ?? true
    for (const id of ['assetClass', 'venue', 'product', 'add']) {
      expect(available(id, {})).toBe(true)
      expect(available(id, { hot: 'cn:gain' })).toBe(false)
    }
    // 认不得的值当没选：还是自选列表。
    expect(available('add', { hot: 'cn:nope' })).toBe(true)
  })
})

describe('搜索框的菜单项', () => {
  it('菜单里一项开关搜索框（勾上是开着），点一下切换；显示热门榜时没有它', () => {
    const search = watchlistSpec.tools!.find((tool) => tool.id === 'search')!
    const closed = fakeCtx()
    const entry = search.menu!(closed.ctx) as Extract<MenuEntry, { type: 'item' }>
    expect(entry.checked).toBe(false)
    entry.onSelect()
    expect(closed.actions).toEqual([{ type: 'set', key: 'search', value: true }])
    const opened = fakeCtx({ search: 'true' })
    expect((search.menu!(opened.ctx) as Extract<MenuEntry, { type: 'item' }>).checked).toBe(true)
    expect(search.available?.(fakeCtx({ hot: 'cn:gain' }).ctx)).toBe(false)
  })
})

describe('自选切到英文', () => {
  beforeAll(() => activateLocale('en'))
  afterAll(() => activateLocale('zh-CN'))
  it('列名、设置项名、筛选 chip 的菜单都是英文', () => {
    const columns = resolveColumns(watchlistSpec.columns, [])
    expect(watchlistSpec.columns?.map((column) => textOf(column.label))).toEqual([
      'Instrument',
      'Last',
      'Change',
      'Change %',
      '24h turnover',
      'Open interest',
      'Funding rate',
    ])
    expect(columns).toHaveLength(7)
    expect(watchlistSpec.fields.map((field) => textOf(field.label)).slice(0, 3)).toEqual([
      'Row spacing',
      'Row style',
      'Row mode',
    ])
    const { ctx } = fakeCtx()
    expect(items(filterEntries(ctx, 'venue', ['x'])).map((entry) => entry.label)[0]).toBe('All exchanges')
  })
})
