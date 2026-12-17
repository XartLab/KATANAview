// SPDX-License-Identifier: AGPL-3.0-only
import { renderToStaticMarkup as renderMarkup } from 'react-dom/server'
import { I18nProvider } from '@lingui/react'
import type { ReactNode } from 'react'
import { formatAxisPrice } from '@katanaview/chart'
import { afterEach, describe, expect, it, vi, beforeAll } from 'vite-plus/test'
import type { PanelContext } from '../kit/types'
import { ChartTradeBar } from './ChartTradeBar'
import { noteLastClose } from './last-close'
import { useTradeScope } from './use-trade-scope'
import { useTopOfBook } from '../kit/use-top-of-book'
import { activateLocale, i18n } from '../../i18n/i18n'

beforeAll(() => activateLocale('zh-CN'))

// 渲染用到 useLingui 的组件要包 I18nProvider。
const renderToStaticMarkup = (node: ReactNode) => renderMarkup(<I18nProvider i18n={i18n}>{node}</I18nProvider>)

vi.mock('./use-trade-scope', () => ({ useTradeScope: vi.fn() }))
vi.mock('../kit/resolve-symbol', () => ({ useResolvedSymbol: () => ({ state: 'loading' }) }))
vi.mock('../kit/use-top-of-book', () => ({ useTopOfBook: vi.fn(() => null) }))

const ctx = {
  instance: { id: 'c1', symbol: 'SIM1USDT-PERP.SIM' },
  settings: { orderQty: 0 },
} as unknown as PanelContext
const scopeWith = (last: string | null) =>
  vi.mocked(useTradeScope).mockReturnValue({
    host: {} as never,
    trading: { last, locked: false, connected: true } as never,
    scope: { accountId: 'a1', instrument: 'SIM1USDT-PERP.SIM' },
  })

describe('图例下面的买卖条（#352 评审）', () => {
  afterEach(() => noteLastClose('c1', null))

  it('回放到第一笔成交前没有价：按钮只写「卖」「买」，不放「—」占位；数量框在两个按钮中间', () => {
    scopeWith(null)
    const html = renderToStaticMarkup(<ChartTradeBar ctx={ctx} />)
    expect(html).toContain('>卖<')
    expect(html).toContain('>买<')
    expect(html).not.toContain('—')
    expect(html.indexOf('>卖<')).toBeLessThan(html.indexOf('aria-label="数量"'))
    expect(html.indexOf('aria-label="数量"')).toBeLessThan(html.indexOf('>买<'))
  })

  it('有盘口时照 TradingView：卖写买一、买写卖一；没有盘口两边写同一个价', () => {
    scopeWith('107738.5')
    noteLastClose('c1', { latest: true, bar: { close: 107_738.5 } as never, precision: 1 })
    vi.mocked(useTopOfBook).mockReturnValueOnce({ bid: 107738.4, ask: 107738.6 })
    const html = renderToStaticMarkup(<ChartTradeBar ctx={ctx} />)
    expect(html).toContain('卖 107738.4')
    expect(html).toContain('买 107738.6')
  })

  it('有价（回放价）就写在按钮上', () => {
    scopeWith('107738.5')
    const html = renderToStaticMarkup(<ChartTradeBar ctx={ctx} />)
    expect(html).toContain('卖 107738.5')
    expect(html).toContain('买 107738.5')
  })

  it('价的写法跟价格轴一样：按图的精度、不带千分位，整数价也补零（评审：买卖条 107,272、轴上 107272.0）', () => {
    noteLastClose('c1', { latest: true, bar: { close: 107_272 } as never, precision: 1 })
    scopeWith('107272')
    const html = renderToStaticMarkup(<ChartTradeBar ctx={ctx} />)
    expect(html).toContain(`卖 ${formatAxisPrice(107_272, 1)}`)
    expect(html).toContain(`买 ${formatAxisPrice(107_272, 1)}`)
    expect(html).toContain('卖 107272.0')
    expect(html).not.toContain('107,272')
  })

  it('数量框没填时是空的、用灰字写默认数量，不是红框里的「0」', () => {
    scopeWith(null)
    const html = renderToStaticMarkup(<ChartTradeBar ctx={ctx} />)
    expect(html).toContain('placeholder="1"')
    expect(html).toContain('value=""')
    expect(html).not.toContain('value="0"')
  })
})
