// SPDX-License-Identifier: AGPL-3.0-only
import '../../i18n/test-locale'
import { I18nProvider } from '@lingui/react'
import { createStore } from '@tanstack/react-store'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vite-plus/test'
import { i18n } from '../../i18n/i18n'
import { sourceFor } from '../../connections/sources/sources'
import { useSearchDirectory } from '../../connections/sources/search-directory'
import { anyConnected, useLiveQuotes } from '../../connections/sources/data-sources'
import { resolveSettings } from '../kit/config'
import { PanelHostContext, type PanelHost } from '../kit/host'
import type { PanelContext } from '../kit/types'
import { DEFAULT_WATCHLISTS, type WatchlistItem, type WatchlistSort } from '../kit/symbol/watchlists'
import { watchlistSpec } from './spec'
import type { DailySummary } from './daily-scope'
import { WatchlistBody } from './WatchlistBody'

// 实时行情和日 K 订阅不提供服务端快照。
vi.mock('../../connections/sources/data-sources', async (original) => ({
  ...(await original<typeof import('../../connections/sources/data-sources')>()),
  useLiveQuotes: vi.fn(() => new Map()),
  anyConnected: vi.fn(() => false),
}))
vi.mock('../../connections/sources/sources', async (original) => ({
  ...(await original<typeof import('../../connections/sources/sources')>()),
  sourceFor: vi.fn(() => null),
}))
vi.mock('../../connections/sources/search-directory', () => ({ useSearchDirectory: vi.fn(() => null) }))
const NO_DAILY: DailySummary = { preparing: [], data: [], config: [], locked: { reason: '', refs: [] } }
const daily = vi.hoisted(() => ({ summary: undefined as DailySummary | undefined }))
vi.mock('./use-daily-prepare', () => ({
  useDailyPrepare: () => ({ of: () => null, summary: () => daily.summary ?? NO_DAILY }),
}))

function render(
  items: WatchlistItem[],
  settings: Record<string, string | boolean> = {},
  sort: WatchlistSort | null = null,
  symbolNotes: Record<string, string> = {},
  symbol: string | null = null,
) {
  const prefs = { connections: [], symbolNotes, watchlists: [{ ...DEFAULT_WATCHLISTS[0], items, sort }] }
  const host = { store: createStore({ prefs }) } as unknown as PanelHost
  const ctx = {
    spec: watchlistSpec,
    settings: resolveSettings(watchlistSpec, settings),
    instance: { config: { columns: [] }, group: 'A', symbol },
  } as unknown as PanelContext
  return renderToStaticMarkup(
    <I18nProvider i18n={i18n}>
      <PanelHostContext value={host}>
        <WatchlistBody ctx={ctx} />
      </PanelHostContext>
    </I18nProvider>,
  )
}

it('自选行不显示笔记控件，保留已有笔记', () => {
  const notes = { 'BTCUSDT-PERP.BYBIT': '等下一次结算' }
  const html = render(
    ['BTCUSDT-PERP.BINANCE', 'BTCUSDT-PERP.BYBIT'].map((ref) => ({ type: 'symbol', ref })),
    {},
    null,
    notes,
  )
  expect(html).not.toContain('data-slot="symbol-note-trigger"')
  expect(html).not.toMatch(/写笔记|有笔记|等下一次结算/)
  expect(notes['BTCUSDT-PERP.BYBIT']).toBe('等下一次结算')
})

it.each([
  ['no_hard_links', '存不了 1（磁盘不支持硬链接）', '请换 NTFS、ext4 或 APFS 才能存日 K'],
  ['lock_failed', '存不了 1（写入锁建不了）', '每隔一会儿自动再试'],
  ['read_only', '存不了 1（别的进程在写）', '只能读不能写'],
])('仓库只读（%s）：表下写明为什么存不了日 K，不说成没接数据源', (reason, shown, tip) => {
  daily.summary = { ...NO_DAILY, locked: { reason, refs: ['600519.XSHG'] } }
  try {
    const html = render([{ type: 'symbol', ref: '600519.XSHG' }])
    expect(html).toContain(shown)
    expect(html).toContain(tip)
    expect(html).not.toContain('待配置')
    expect(html).not.toContain('数据源不在本机服务里')
  } finally {
    daily.summary = undefined
  }
})

it('未连接的空表保留连接操作，添加固定在工具条', () => {
  const html = render([])
  expect(html).not.toContain('添加品种')
  expect(html).toContain('连接…')
})
it.each(['w-default', '@all', '@ungrouped'])('已连接的空表 %s 不重复工具条的添加入口', (list) => {
  vi.mocked(anyConnected).mockReturnValueOnce(true)
  const html = render([], { list })
  expect(html).not.toContain('添加品种')
  expect(html).not.toContain('筛选自选')
  expect(html).not.toContain('连接…')
})
it('在列表内筛选无结果时仍可添加品种，也可以清除筛选', () => {
  const html = render([{ type: 'symbol', ref: 'BTCUSDT-PERP.BINANCE' }], { venue: 'XSHG', filtersOpen: true })
  expect(html).toContain('没有匹配的品种')
  expect(html).toContain('清除筛选')
  expect(html).not.toContain('添加品种')
  expect(html).toContain('筛选自选')
})

it('未连实时源仍能看到目录收益率和汇率，缺价品种有提示，目录值不冒充 24 小时行情', () => {
  const refs = ['US10Y.UST', 'CN10Y.CGB', 'EURUSD.FX', 'ABC.NASDAQ']
  const directory = {
    status: 'ready' as const,
    refreshing: false,
    instruments: [],
    sources: [],
    failures: [],
    loadedAt: 0,
    referenceRefs: new Set(refs),
    byRef: new Map(),
    quotes: new Map(
      refs.slice(0, 3).map((ref, i) => [ref, { last: [4.12, 1.68, 1.1234][i], changePercent: 0, quoteVolume: 0 }]),
    ),
  }
  vi.mocked(useSearchDirectory).mockReturnValueOnce(directory)
  const html = render(
    [...refs, 'BTCUSDT-PERP.BINANCE'].map((ref) => ({ type: 'symbol', ref })),
    {},
    { column: 'price', descending: false },
  )
  expect(useLiveQuotes).toHaveBeenLastCalledWith(['BTCUSDT-PERP.BINANCE'], [])
  expect(html).toContain('4.12%')
  expect(html).toContain('1.68%')
  expect(html).toContain('1.1234<')
  expect(html.indexOf('1.1234<')).toBeLessThan(html.indexOf('1.68%'))
  expect(html.indexOf('1.68%')).toBeLessThan(html.indexOf('4.12%'))
  expect(html.indexOf('4.12%')).toBeLessThan(html.indexOf('>未接行情<'))
  expect(html.match(/>参考</g)).toHaveLength(3)
  expect(html.match(/>未接行情</g)).toHaveLength(1)
  expect(html).toContain('非实时')
  expect(html).toMatch(/(?:美国财政部|US10Y\.UST) · 参考值（非实时）/)
  expect(html).not.toContain('价格都不显示')
  expect(html).not.toContain('0.00%')
})

it('盘中等行情和断流时都不把盘后包收盘当最新价，收到订阅后才显示', () => {
  const ref = '600519.XSHG'
  const items: WatchlistItem[] = [{ type: 'symbol', ref }]
  const quote = { last: 1200.15, changePercent: 2, quoteVolume: 100 }
  const directory = {
    status: 'ready' as const,
    refreshing: false,
    instruments: [],
    byRef: new Map(),
    quotes: new Map([[ref, quote]]),
    sources: ['service:ashare'],
    loadedAt: 0,
    failures: [],
  }
  for (const live of [false, true, false]) {
    vi.mocked(sourceFor).mockReturnValueOnce({ id: 'service:ashare' } as ReturnType<typeof sourceFor>)
    vi.mocked(anyConnected).mockReturnValueOnce(true)
    vi.mocked(useSearchDirectory).mockReturnValueOnce(directory)
    vi.mocked(useLiveQuotes).mockReturnValueOnce(live ? new Map([[ref, { ...quote, last: 1300.25 }]]) : new Map())
    const html = render(items, {}, null, {}, ref)
    expect(html).not.toContain('1,200.15')
    expect(html.includes('1,300.25')).toBe(live)
    expect(html.includes('kc-wl-quote')).toBe(live)
    if (live) expect(html.slice(html.indexOf('kc-wl-quote'))).toContain('1,300.25')
  }
})

it('选中标记跟着完整品种，另一市场的同名报价不会串进摘要', () => {
  const ref = 'BTCUSDT-PERP.BYBIT'
  const other = 'BTCUSDT-PERP.BINANCE'
  const items: WatchlistItem[] = [other, ref].map((symbol) => ({ type: 'symbol', ref: symbol }))
  vi.mocked(anyConnected).mockReturnValueOnce(true)
  vi.mocked(useLiveQuotes).mockReturnValueOnce(new Map([[other, { last: 31, changePercent: 1, quoteVolume: 12 }]]))
  const html = render(items, {}, null, {}, ref)
  expect(html.match(/kc-wl-opened-marker/g)).toHaveLength(1)
  expect(html.split(`data-ref="${ref}"`)[1]).toContain('kc-wl-opened-marker')
  expect(html).not.toContain('kc-wl-quote')
})

it('热门榜在工具栏上是锚定弹层的触发器，收起时不渲染榜单', () => {
  const tool = watchlistSpec.tools!.find((item) => item.id === 'hot')!
  const html = renderToStaticMarkup(<I18nProvider i18n={i18n}>{tool.render({} as PanelContext)}</I18nProvider>)
  expect(html).toContain('data-slot="popover-trigger"')
  expect(html).toContain('aria-label="热门榜"')
  expect(html).not.toContain('role="radiogroup"')
})
