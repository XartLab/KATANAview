import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vite-plus/test'
import type { PanelContext } from '../kit/types'
import { ChartTradeBar } from './ChartTradeBar'
import { useTradeScope } from './use-trade-scope'

vi.mock('./use-trade-scope', () => ({ useTradeScope: vi.fn() }))

const ctx = { instance: { id: 'c1', symbol: 'SIM1USDT.P@sim' }, settings: { orderQty: 0 } } as unknown as PanelContext
const scopeWith = (last: string | null) =>
  vi.mocked(useTradeScope).mockReturnValue({
    host: {} as never,
    trading: { last, locked: false } as never,
    scope: { accountId: 'a1', instrument: 'SIM1USDT.P@sim' },
  })

describe('图例下面的买卖条（#352 评审）', () => {
  it('回放到第一笔成交前没有价：按钮只写「卖」「买」，不放「—」占位；数量框在两个按钮中间', () => {
    scopeWith(null)
    const html = renderToStaticMarkup(<ChartTradeBar ctx={ctx} />)
    expect(html).toContain('>卖<')
    expect(html).toContain('>买<')
    expect(html).not.toContain('—')
    expect(html.indexOf('>卖<')).toBeLessThan(html.indexOf('aria-label="数量"'))
    expect(html.indexOf('aria-label="数量"')).toBeLessThan(html.indexOf('>买<'))
  })

  it('有价（回放价）就写在按钮上', () => {
    scopeWith('107738.5')
    const html = renderToStaticMarkup(<ChartTradeBar ctx={ctx} />)
    expect(html).toContain('卖 107,738.5')
    expect(html).toContain('买 107,738.5')
  })

  it('数量框没填时是空的、用灰字写默认数量，不是红框里的「0」', () => {
    scopeWith(null)
    const html = renderToStaticMarkup(<ChartTradeBar ctx={ctx} />)
    expect(html).toContain('placeholder="1"')
    expect(html).toContain('value=""')
    expect(html).not.toContain('value="0"')
  })
})
