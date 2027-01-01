// SPDX-License-Identifier: AGPL-3.0-only
import { renderToStaticMarkup as renderMarkup } from 'react-dom/server'
import { I18nProvider } from '@lingui/react'
import type { ReactNode } from 'react'
import { formatAxisPrice } from '@katanaview/chart'
import { afterEach, describe, expect, it, vi, beforeAll } from 'vite-plus/test'
import { PanelHostContext, type PanelHost } from '../../kit/host'
import type { PanelContext } from '../../kit/types'
import { ChartTradeBar, ChartTradeNote } from './ChartTradeBar'
import { localService } from '../../../connections/service/local-service'
import { noteChartFeedState } from '../hud/feed-state'
import { noteLastClose } from '../hud/last-close'
import { useTradeBar } from './use-trade-bar'
import { useTradeScope } from './use-trade-scope'
import { sellRejection, useSpotSellable } from '../../ledger-tables/spot-sellable'
import { clearNote, noteResult } from '../../kit/order/trade-note'
import { useTopOfBook } from '../../kit/symbol/use-top-of-book'
import { activateLocale, i18n } from '../../../i18n/i18n'

beforeAll(() => activateLocale('zh-CN'))

// 渲染用到 useLingui 的组件要包 I18nProvider。
const renderToStaticMarkup = (node: ReactNode) => renderMarkup(<I18nProvider i18n={i18n}>{node}</I18nProvider>)

vi.mock('./use-trade-scope', () => ({ useTradeScope: vi.fn() }))
vi.mock('./trade-menu', () => ({ noteHiddenSell: vi.fn() }))
vi.mock('../../ledger-tables/spot-sellable', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../ledger-tables/spot-sellable')>()),
  useSpotSellable: vi.fn(() => null),
  sellRejection: vi.fn(() => null),
}))
vi.mock('../../kit/symbol/resolve-symbol', () => ({ useResolvedSymbol: () => ({ state: 'loading' }) }))
vi.mock('../../kit/symbol/use-top-of-book', () => ({ useTopOfBook: vi.fn(() => null) }))

const ctx = {
  instance: { id: 'c1', symbol: 'SIM1USDT-PERP.SIM' },
  settings: { orderQty: 0 },
} as unknown as PanelContext
const scopeWith = (last: string | null) =>
  vi.mocked(useTradeScope).mockReturnValue({
    host: {} as never,
    trading: { last, locked: false, connected: true } as never,
    scope: { accountId: 'a1', instrument: 'SIM1USDT-PERP.SIM' },
    account: null,
    hold: null,
    draftAccount: 'a1',
  })

const tile = (side: 'sell' | 'buy', price: string | null) =>
  new RegExp(
    `class="kc-trade-tile is-${side}"[^>]*>${price === null ? '' : `<span class="kc-trade-tile-price">${price.replace('.', '\\.')}</span>`}<span class="kc-trade-tile-side">${side === 'sell' ? '卖' : '买'}</span>`,
  )

describe('图例下面的快捷买卖（照 TradingView 2026-12 版）', () => {
  afterEach(() => {
    noteLastClose('c1', null)
    noteChartFeedState('c1', null, 0)
    vi.restoreAllMocks()
  })

  it('实色的卖出块与买入块：价在上、「卖」「买」在下；数量是两块中间不带框的字', () => {
    scopeWith('107738.5')
    const html = renderToStaticMarkup(<ChartTradeBar ctx={ctx} />)
    expect(html).toMatch(tile('sell', '107738.5'))
    expect(html).toMatch(tile('buy', '107738.5'))
    expect(html.indexOf('is-sell')).toBeLessThan(html.indexOf('kc-trade-qty-text'))
    expect(html.indexOf('kc-trade-qty-text')).toBeLessThan(html.indexOf('is-buy'))
    expect(html).toMatch(/<button[^>]*class="kc-trade-qty-text"[^>]*>1<\/button>/)
    expect(html).toContain('role="checkbox"')
    expect(html).toContain('aria-checked="false"')
  })

  it.each([
    ['none', '不能卖空'],
    ['t1', '下一个交易日'],
    ['reserved', '先撤单'],
  ] as const)('一股都卖不了（%s）时卖出块照样摆着，灰掉并写原因', (blocked, reason) => {
    scopeWith('20')
    vi.mocked(useSpotSellable).mockReturnValueOnce({ qty: '0', blocked, t1: false })
    const html = renderToStaticMarkup(<ChartTradeBar ctx={ctx} />)
    const sell = html.match(/<button[^>]*is-sell[^>]*>/)?.[0]
    expect(sell).toContain('disabled=""')
    expect(sell).toMatch(new RegExp(`aria-label="[^"]*${reason}`))
    expect(html.match(/<button[^>]*is-buy[^>]*>/)?.[0]).not.toContain('disabled')
  })

  it('图上还没有价格时卖出（按钮、快捷键同一条路）：卖不了先写明原因，不下单', async () => {
    const place = vi.fn()
    const shown = () =>
      renderToStaticMarkup(
        <PanelHostContext value={{ execution: { place } } as unknown as PanelHost}>
          <ChartTradeNote ctx={ctx} />
        </PanelHostContext>,
      )
    scopeWith(null)
    let bar!: ReturnType<typeof useTradeBar>
    const Probe = () => ((bar = useTradeBar(ctx)), null)
    renderToStaticMarkup(<Probe />)
    bar!.onTrade('sell')
    await Promise.resolve()
    expect(shown()).toBe('')
    vi.mocked(sellRejection).mockReturnValueOnce({ ok: false, code: 'position', message: '没有可卖的' })
    bar!.onTrade('sell')
    await Promise.resolve()
    expect(shown()).toContain('没有可卖的')
    expect(place).not.toHaveBeenCalled()
    clearNote('c1')
  })

  it('买卖条没摆出来时，被拒的原因单独写出来；没有被拒就什么都不占', async () => {
    const html = () =>
      renderToStaticMarkup(
        <PanelHostContext value={{} as PanelHost}>
          <ChartTradeNote ctx={ctx} />
        </PanelHostContext>,
      )
    expect(html()).toBe('')
    await noteResult('c1', Promise.resolve({ ok: false, code: 'position', message: '没有可卖的' }))
    expect(html()).toContain('role="status"')
    expect(html()).toContain('没有可卖的')
    clearNote('c1')
  })

  it('回放到第一笔成交前没有价：块里只写「卖」「买」，不放「—」占位', () => {
    scopeWith(null)
    const html = renderToStaticMarkup(<ChartTradeBar ctx={ctx} />)
    expect(html).toMatch(tile('sell', null))
    expect(html).toMatch(tile('buy', null))
    expect(html).not.toContain('—')
  })

  it('公式品种的买卖两块置灰并写原因', () => {
    scopeWith('15.6')
    const symbol = 'BTCUSDT@OKX/ETHUSDT@OKX.FORMULA'
    const spread = { ...ctx, instance: { id: 'c1', symbol } } as unknown as PanelContext
    const html = renderToStaticMarkup(<ChartTradeBar ctx={spread} />)
    expect(html.match(/<button[^>]*aria-label="公式品种只能看图，不能下单。"[^>]*disabled=""/g)).toHaveLength(2)
  })

  it('有盘口时照 TradingView：卖写买一、买写卖一', () => {
    scopeWith('107738.5')
    noteLastClose('c1', { latest: true, bar: { close: 107_738.5 } as never, precision: 1 })
    vi.mocked(useTopOfBook).mockReturnValueOnce({ bid: 107738.4, ask: 107738.6 })
    const html = renderToStaticMarkup(<ChartTradeBar ctx={ctx} />)
    expect(html).toMatch(tile('sell', '107738.4'))
    expect(html).toMatch(tile('buy', '107738.6'))
  })

  it('悬停说明写市价与数量（快捷键由提示框从快捷键表读）', () => {
    scopeWith('107738.5')
    const html = renderToStaticMarkup(<ChartTradeBar ctx={ctx} />)
    expect(html).toContain('aria-label="市价买 1"')
    expect(html).toContain('aria-label="市价卖 1"')
  })

  it('价的写法跟价格轴一样：按图的精度、不带千分位，整数价也补零', () => {
    noteLastClose('c1', { latest: true, bar: { close: 107_272 } as never, precision: 1 })
    scopeWith('107272')
    const html = renderToStaticMarkup(<ChartTradeBar ctx={ctx} />)
    expect(html).toContain(`>${formatAxisPrice(107_272, 1)}<`)
    expect(html).toContain('>107272.0<')
    expect(html).not.toContain('107,272')
  })

  it('本机服务断开时买卖两块置灰、清掉旧价，点击不下单（#3881）', async () => {
    scopeWith('107738.5')
    vi.spyOn(localService, 'get').mockReturnValue({
      status: 'disconnected',
      message: '连不上本机服务',
      wasConnected: true,
    })
    const html = renderToStaticMarkup(<ChartTradeBar ctx={ctx} />)
    expect(html).toMatch(tile('sell', null))
    expect(html).toMatch(tile('buy', null))
    expect(html).not.toContain('107738.5')
    expect(html.match(/<button[^>]*aria-label="本机服务断了"[^>]*disabled=""/g)).toHaveLength(2)
    const place = vi.fn()
    let bar!: ReturnType<typeof useTradeBar>
    const Probe = () => ((bar = useTradeBar(ctx)), null)
    renderToStaticMarkup(
      <PanelHostContext value={{ execution: { place } } as unknown as PanelHost}>
        <Probe />
      </PanelHostContext>,
    )
    bar!.onTrade('buy')
    await Promise.resolve()
    expect(place).not.toHaveBeenCalled()
  })

  it('行情断流保留图表时买卖两块同样置灰且不显示旧价（#3881）', () => {
    scopeWith('107738.5')
    noteChartFeedState('c1', 'feed', Date.UTC(2026, 11, 30, 14, 5))
    const html = renderToStaticMarkup(<ChartTradeBar ctx={ctx} />)
    expect(html).toMatch(tile('sell', null))
    expect(html).toMatch(tile('buy', null))
    expect(html).not.toContain('107738.5')
    expect(html.match(/<button[^>]*aria-label="行情断了，正在重连"[^>]*disabled=""/g)).toHaveLength(2)
  })
})
