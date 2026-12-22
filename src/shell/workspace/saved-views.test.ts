// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { activeView, applyView, emptyFilter, SAVED_VIEWS } from '@katanaview/market/catalog'
import { effectiveFilter, providerForView, viewDirectoryState, visibleViews } from './saved-views'

// 品种搜索的已保存视图（#722）：正式构建只列已连数据源撑得起的；开发构建全列，没支撑的标出来。
const ids = (entries: ReturnType<typeof visibleViews>) => entries.map((entry) => entry.view.id)

describe('已保存视图列哪些', () => {
  it('正式构建没连数据源时只剩「全部」', () => {
    expect(ids(visibleViews(true, []))).toEqual(['all'])
  })

  it('正式构建只列目录里有品种的交易所圈得到的视图', () => {
    const entries = visibleViews(true, [{ venue: 'BINANCE' }, { venue: 'XSHE' }])
    expect(ids(entries)).toEqual(['all', 'ashare'])
    for (const entry of entries) expect(entry.backed, entry.view.id).toBe(true)
  })

  it('开发构建全列，没支撑的标 backed: false', () => {
    const entries = visibleViews(false, [{ venue: 'SIM' }])
    expect(ids(entries)).toEqual(SAVED_VIEWS.map((view) => view.id))
    expect(entries.filter((entry) => !entry.backed).map((entry) => entry.view.id)).toEqual([
      'hyperliquid',
      'cme',
      'us',
      'hk',
      'ashare',
    ])
  })
})

describe('点「无数据源」预选哪个提供方（#1652）', () => {
  const view = (id: string) => SAVED_VIEWS.find((item) => item.id === id)!
  const sources = [
    { id: 'service:sim', venues: ['SIM', 'XSHG', 'CME'] },
    { id: 'service:okx', venues: ['OKX'] },
    { id: 'service:ashare', venues: ['XSHG', 'XSHE', 'BJSE'] },
  ]

  it('有数据源声明了这个视图圈的交易所：预选它（去掉 service: 前缀），模拟行情不算', () => {
    expect(providerForView(view('ashare'), sources)).toBe('ashare')
  })

  it('没有数据源供这个视图：不预选', () => {
    expect(providerForView(view('cme'), sources)).toBeUndefined()
    expect(providerForView(view('all'), sources)).toBeUndefined()
  })

  it('正式构建中，未开但能接入的市场保留入口；美股优先全市场目录，只有 BIT 时也能添加', () => {
    const us = { id: 'service:bit', venues: ['BIT'] }
    const both = [...sources, us, { id: 'service:alpaca', venues: ['XNAS', 'ARCX'] }]
    const entries = visibleViews(true, [{ venue: 'BINANCE' }], SAVED_VIEWS, both)
    expect(ids(entries)).toEqual(['all', 'us', 'ashare'])
    expect(entries.filter((entry) => entry.backed).map((entry) => entry.view.id)).toEqual(['all'])
    expect(providerForView(view('us'), both)).toBe('alpaca')
    expect(providerForView(view('us'), [us])).toBe('bit')
    expect(ids(visibleViews(true, [{ venue: 'BIT' }]))).toEqual(['all', 'us'])
    expect(ids(visibleViews(true, [], SAVED_VIEWS, [sources[0]]))).toEqual(['all'])
  })

  it('A 股已连时区分等待目录、上游失败、目录为空，不再提示缺连接', () => {
    const ashare = view('ashare')
    const current = { sources: ['service:binance'], failures: [] }
    expect(viewDirectoryState(ashare, sources, current)).toBeUndefined()
    expect(viewDirectoryState(ashare, sources, { ...current, pending: ['service:ashare'] })).toBe('loading')
    expect(viewDirectoryState(ashare, sources, { ...current, pending: ['service:sim'] })).toBeUndefined()
    expect(viewDirectoryState(ashare, sources, { sources: ['service:ashare'], failures: [] })).toBe('empty')
    expect(
      viewDirectoryState(ashare, sources, {
        sources: ['service:ashare'],
        failures: [{ source: 'service:ashare', name: 'A 股', message: '超时' }],
      }),
    ).toBe('error')
  })
})

describe('选着的视图被藏起来时按「全部」搜（#1285）', () => {
  // 「功能不在就会失败」：把 effectiveFilter 换成原样返回 filter（不回落），头一条立刻红。
  const hk = applyView('hk')

  it('正式构建：港股的数据源断了，港股视图被藏，生效的是「全部」；数据源回来，回到港股', () => {
    const away = effectiveFilter(hk, visibleViews(true, [{ venue: 'BINANCE' }]))
    expect(activeView(away)).toBe('all')
    expect(away).toEqual(emptyFilter())
    // 存的选择没动：数据源回来，视图又列出来，生效的照原视图。
    expect(activeView(hk)).toBe('hk')
    const back = effectiveFilter(hk, visibleViews(true, [{ venue: 'BINANCE' }, { venue: 'XHKG' }]))
    expect(back).toBe(hk)
    expect(activeView(back)).toBe('hk')
  })

  it('开发构建全列，选着没支撑的视图也照原样；不是哪个视图的自定义筛选照原样', () => {
    expect(effectiveFilter(hk, visibleViews(false, [{ venue: 'SIM' }]))).toBe(hk)
    const custom = { ...emptyFilter(), category: 'crypto' as const, venues: ['OKX'] }
    expect(activeView(custom)).toBeNull()
    expect(effectiveFilter(custom, visibleViews(true, []))).toBe(custom)
  })
})
