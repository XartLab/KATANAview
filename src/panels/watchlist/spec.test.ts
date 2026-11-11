// SPDX-License-Identifier: AGPL-3.0-only
import { afterAll, beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale } from '../../i18n/i18n'
import { textOf } from '../../i18n/text'
import { emptyConfig, orderedTools, resolveColumns, resolveSettings } from '../kit/config'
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
  it('列照 TradingView：品种（固定）、最新价、涨跌、涨跌%；成交额、持仓量、资金费率默认不显示', () => {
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

  it('默认紧凑行距（单行，照 TradingView）、不筛选；设置窗只有表格一节，列表与筛选在工具条上改', () => {
    expect(resolveSettings(watchlistSpec, {})).toEqual({
      density: 'compact',
      layout: 'standard',
      rowMode: 'normal',
      groupBy: 'custom',
      logo: true,
      symbolDisplay: 'symbol',
      summary: false,
      search: false,
      summaryStat: 'avg',
      list: '',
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
      'assetClass',
      'venue',
      'hot',
      'hotVenues',
      'product',
    ])
  })

  it('新面板的工具条默认只留 联动 · 列表名 ‖ 添加 · 设置；热门榜与三个筛选收起，⋮ 菜单里还在', () => {
    const hidden = emptyConfig(watchlistSpec).toolbar.hidden
    const onBar = orderedTools(watchlistSpec.tools!, emptyConfig(watchlistSpec).toolbar)
      .filter((entry) => !entry.hidden)
      .map((entry) => entry.tool.id)
    expect(onBar).toEqual(['group', 'list', 'add', 'settings'])
    expect(hidden).toEqual(['hot', 'assetClass', 'venue', 'product'])
    for (const id of hidden) expect(watchlistSpec.tools!.find((tool) => tool.id === id)!.menu).toBeTypeOf('function')
    // 已经存着工具条配置的面板照存档，不迁移。
    expect(emptyConfig().toolbar.hidden).toEqual([])
  })

  it('工具条的工具：联动、列表、热门榜、三个筛选 chip、添加、齿轮；列表与联动不能隐藏', () => {
    expect(watchlistSpec.tools?.map((tool) => tool.id)).toEqual([
      'group',
      'list',
      'hot',
      'assetClass',
      'venue',
      'product',
      'add',
      'settings',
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
    expect(Object.keys(watchlistSpec.dialogs ?? {})).toEqual(['lists', 'listPrompt', 'listAlert', 'symbolNote', 'hot'])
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
      'Turnover',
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
