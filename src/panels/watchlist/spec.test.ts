// SPDX-License-Identifier: AGPL-3.0-only
import { afterAll, beforeAll, describe, expect, it, vi } from 'vite-plus/test'
import { activateLocale } from '../../i18n/i18n'
import { textOf } from '../../i18n/text'
import { columnGroupOf } from '../kit/table/column-groups'
import { resolveColumns, resolveSettings } from '../kit/config'
import type { MenuEntry, PanelAction, PanelContext, ShellDialog } from '../kit/types'
import { filterEntries, filterLabel, filterOn } from './watchlist-filters'
import { addWatchlistSymbols, selectWatchlistSymbol } from './watchlist-actions'
import { watchlistSpec } from './spec'

const items = (entries: readonly MenuEntry[]) =>
  entries.filter((entry): entry is Extract<MenuEntry, { type: 'item' }> => entry.type === 'item')

function fakeCtx(settings: Record<string, string | boolean> = {}) {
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
  it('自选默认四列，成交额、持仓量和资金费率按需开启', () => {
    const columns = resolveColumns(watchlistSpec.columns, [])
    expect(columns.map((column) => [column.id, column.visible])).toEqual([
      ['symbol', true],
      ['price', true],
      ['delta', true],
      ['change', true],
      ['volume', false],
      ['oi', false],
      ['funding', false],
      // A 股列（#2168）默认都不显示：不为新列多占像素。
      ['board', false],
      ['turnover', false],
      ['volRatio', false],
      ['mcap', false],
      ['fmcap', false],
      ['limit', false],
      ['limitGap', false],
      ['streak', false],
      ['addedAt', false],
      ['sinceAdded', false],
      // 财务组（TSP 的财务十列）也默认不显示，在列设置里成一组。
      ['eps', false],
      ['bps', false],
      ['roe', false],
      ['peTtm', false],
      ['pb', false],
      ['grossMargin', false],
      ['netMargin', false],
      ['revenueYoy', false],
      ['netIncomeParentYoy', false],
      ['debtRatio', false],
      // 图组（#2978）：分时小图、日 K 小图，默认不显示。
      ['intraday', false],
      ['dailyK', false],
    ])
    expect(watchlistSpec.columns?.[0].fixed).toBe(true)
    // 财务十列在列设置里是一组「财务」、两个小图是一组「图」，别的列不分组。
    const groups = (watchlistSpec.columns ?? []).map((column) => columnGroupOf(column))
    expect(groups.filter(Boolean)).toHaveLength(12)
    expect(groups.slice(-12, -2).every((group) => group !== undefined && textOf(group) === '财务')).toBe(true)
    expect(groups.slice(-2).every((group) => group !== undefined && textOf(group) === '图')).toBe(true)
  })

  it('默认宽松行距、不筛选；设置窗只有表格一节，列表与筛选在工具条上改', () => {
    expect(resolveSettings(watchlistSpec, {})).toEqual({
      density: 'compact',
      layout: 'table',
      rowMode: 'normal',
      logo: true,
      // 图组的设置（#2978）：分时自适应纵轴、不带竞价段、日 K 近 20 根。
      intradayAxis: 'auto',
      auction: false,
      dailyBars: '20',
      summary: false,
      summaryStat: 'avg',
      groupStat: 'avg',
      filtersOpen: false,
      miniK: false,
      list: '',
      viewSort: '',
      assetClass: 'all',
      venue: 'all',
      product: 'all',
      board: 'all',
      ranges: '',
      hot: '',
      hotVenues: '',
    })
    expect(watchlistSpec.tabs.map(([id]) => id)).toEqual(['table'])
    expect(watchlistSpec.fields.filter((field) => field.tab === 'view').map((field) => field.key)).toEqual([
      'summaryStat',
      'filtersOpen',
      'miniK',
      'list',
      'viewSort',
      'assetClass',
      'venue',
      'board',
      'ranges',
      'hot',
      'hotVenues',
      'product',
    ])
  })

  it('联动、列表和添加固定，筛选按需展开', () => {
    expect(watchlistSpec.tools?.map((tool) => tool.id)).toEqual([
      'group',
      'list',
      'add',
      'filters',
      'miniK',
      'hot',
      'assetClass',
      'venue',
      'product',
      'board',
      'ranges',
      'settings',
    ])
    expect(watchlistSpec.tools?.filter((tool) => tool.keep).map((tool) => tool.id)).toEqual(['group', 'list', 'add'])
  })

  it('迷你 K 线用面板动作双向切换，不改表格的行样式', () => {
    const tool = watchlistSpec.tools!.find((item) => item.id === 'miniK')!
    for (const enabled of [false, true]) {
      const { ctx, actions } = fakeCtx({ layout: 'standard' })
      const entry = tool.menu!({ ...ctx, settings: { ...ctx.settings, miniK: enabled } }) as Extract<
        MenuEntry,
        { type: 'item' }
      >
      expect(entry.checked).toBe(enabled)
      entry.onSelect()
      expect(actions).toEqual([{ type: 'set', key: 'miniK', value: !enabled }])
    }
  })

  it('「添加品种」打开品种搜索的加入模式，带上这个面板的列表', () => {
    const { ctx, dialogs } = fakeCtx({ list: 'w-main' })
    addWatchlistSymbols(ctx, [{ id: 'w-main', name: '独立', items: [], sort: null }])
    expect(dialogs).toEqual([{ type: 'instruments', mode: 'watchlist', list: 'w-main' }])
    const all = fakeCtx({ list: '@all' })
    addWatchlistSymbols(all.ctx, [
      { id: 'first', name: '旗标', flag: 'red', items: [], sort: null },
      { id: 'home', name: '普通', items: [], sort: null },
    ])
    expect(all.dialogs).toEqual([{ type: 'instruments', mode: 'watchlist', list: 'home' }])
  })

  it('点品种经面板动作联动，拒绝时显示宿主理由', () => {
    const { ctx, actions } = fakeCtx()
    expect(selectWatchlistSymbol(ctx, 'BTCUSDT-PERP.BINANCE')).toBeNull()
    expect(actions).toEqual([{ type: 'symbol', symbol: 'BTCUSDT-PERP.BINANCE' }])
    expect(
      selectWatchlistSymbol(
        { ...ctx, dispatch: () => ({ ok: false, message: '当前品种不可用' }) },
        'ETHUSDT-PERP.BINANCE',
      ),
    ).toBe('当前品种不可用')
    const showAlertOnChart = vi.fn(() => ({ ok: true as const, id: 'c1' }))
    expect(selectWatchlistSymbol(ctx, 'SOLUSDT-PERP.BINANCE', { showAlertOnChart })).toBeNull()
    expect(showAlertOnChart).toHaveBeenCalledWith('SOLUSDT-PERP.BINANCE', undefined)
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

  it('「热门榜」从溢出菜单打开对话框；显示着热门榜时筛选不出现（榜是只读的）', () => {
    const { ctx } = fakeCtx()
    const opened: string[] = []
    ;(ctx as { openPanelDialog: (name: string) => void }).openPanelDialog = (name) => opened.push(name)
    const entry = watchlistSpec.tools!.find((tool) => tool.id === 'hot')!.menu!(ctx) as Extract<
      MenuEntry,
      { type: 'item' }
    >
    entry.onSelect()
    expect(opened).toEqual(['hot'])
    expect(Object.keys(watchlistSpec.dialogs ?? {})).toEqual(['lists', 'symbolNote', 'hot', 'ranges', 'import'])
    const available = (id: string, settings: Record<string, string | boolean>) =>
      watchlistSpec.tools!.find((tool) => tool.id === id)!.available?.(fakeCtx(settings).ctx) ?? true
    for (const id of ['assetClass', 'venue', 'product', 'board', 'ranges', 'miniK']) {
      expect(available(id, {})).toBe(id === 'miniK')
      expect(available(id, { filtersOpen: true })).toBe(true)
      expect(available(id, { hot: 'cn:gain' })).toBe(false)
    }
    // 认不得的值当没选：还是自选列表。
    expect(available('miniK', { hot: 'cn:nope' })).toBe(true)
  })
})

describe('板块筛选多选（W10）', () => {
  it('勾一个板块是加进去、再勾去掉，菜单不关；「全部板块」清掉；chip 写选中的名字或个数', () => {
    const { ctx, actions } = fakeCtx({ board: 'chinext' })
    const entries = items(filterEntries(ctx, 'board', ['main', 'chinext', 'star']))
    expect(entries.map((entry) => [entry.label, entry.checked, entry.keep ?? false])).toEqual([
      ['全部板块', false, false],
      ['主板', false, true],
      ['创业板', true, true],
      ['科创板', false, true],
    ])
    entries[3].onSelect()
    entries[2].onSelect()
    entries[0].onSelect()
    expect(actions).toEqual([
      { type: 'set', key: 'board', value: 'chinext,star' },
      { type: 'set', key: 'board', value: 'all' },
      { type: 'set', key: 'board', value: 'all' },
    ])
    expect(filterLabel(fakeCtx({ board: 'star,chinext' }).ctx, 'board')).toBe('创业板、科创板')
    expect(filterLabel(fakeCtx({ board: 'main,star,etf' }).ctx, 'board')).toBe('3 个板块')
    expect(filterLabel(fakeCtx().ctx, 'board')).toBe('全部板块')
    expect(filterOn(fakeCtx({ board: 'etf' }).ctx, 'board')).toBe(true)
    expect(filterOn(fakeCtx().ctx, 'board')).toBe(false)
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
      '涨跌%',
      '24h turnover',
      'Open interest',
      'Funding rate',
      'Board',
      'Turnover rate',
      'Volume ratio',
      'Market cap',
      'Float market cap',
      'Limit up/down prices',
      'To limit up',
      'Streak',
      'Added',
      'Since added',
      'EPS',
      'BPS',
      'ROE',
      'P/E (TTM)',
      'P/B',
      'Gross margin',
      'Net margin',
      'Revenue YoY',
      'Net income YoY',
      'Debt ratio',
      'Intraday',
      'Daily',
    ])
    expect(columns).toHaveLength(29)
    expect(watchlistSpec.fields.map((field) => textOf(field.label)).slice(0, 3)).toEqual([
      'Row spacing',
      'Row style',
      'Row mode',
    ])
    const { ctx } = fakeCtx()
    expect(items(filterEntries(ctx, 'venue', ['x'])).map((entry) => entry.label)[0]).toBe('All exchanges')
  })
})
