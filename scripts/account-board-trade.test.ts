// SPDX-License-Identifier: AGPL-3.0-only
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vite-plus/test'
import { compareTickets, TradeExamples, tradeExamples, tradeFlows } from '../design/account-board/TradeExamples'
import { OrderTicketUsage } from '../design/account-board/gallery/usage/OrderTicketUsage'
import orderFlow from '../design/account-board/gallery/patterns/order-to-confirmation'
import monitoring from '../design/account-board/gallery/patterns/position-monitoring'

const render = (id: string) => renderToStaticMarkup(createElement(TradeExamples, { id }))

describe('交易白板使用同版本的 KatanaUI 原例', () => {
  it('首屏只保留参考和组件库原例，不加载旧票据', () => {
    const ids = compareTickets.map(([id]) => id)
    expect(ids, '交易白板直接挂载 OrderTicketUsage，请勿另挂票据').toEqual(['ticket-reference', 'library-ticket'])
    expect(tradeExamples.get('library-ticket')).toBe(OrderTicketUsage)
    const html = render('library-ticket')
    for (const slot of ['order-ticket', 'ticket-action', 'ticket-take-profit', 'ticket-stop-loss'])
      expect(html, '检查开平仓和两条保护腿的默认配置').toContain('data-slot="' + slot + '"')
  })

  it('完整流程在白板有入口，下单和持仓两页都使用 Gallery 的组合', () => {
    const ids = tradeFlows.flatMap(([, pieces]) => pieces.map(([id]) => id))
    expect(ids).toEqual(expect.arrayContaining(['library-order-flow', 'library-positions']))
    expect(tradeExamples.get('library-order-flow')).toBe(orderFlow.Demo)
    expect(tradeExamples.get('library-positions')).toBe(monitoring.Demo)
    const submit = render('library-order-flow')
    expect(submit).toContain('data-slot="order-ticket"')
    expect(submit).toContain('一键下单')
    expect(submit).toContain('订单簿')
    const manage = render('library-positions')
    expect(manage).toContain('持仓与委托')
    expect(manage).toContain('aria-label="平仓 ')
    expect(manage).toContain('aria-label="设置止盈止损 ')
  })
})
