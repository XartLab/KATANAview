// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { domColumnHint } from './dom-hints'

describe('DOM 列头提示（#1646）', () => {
  const view = { retention: 0, flow: 'volume', depth: 'single' } as const

  it('Delta 写公式与真实的统计范围：保留 0 是打开或清空以来，设了秒数是最近几秒', () => {
    const since = domColumnHint('delta', view)
    expect(since).toContain('(主动买 − 主动卖) ÷ (主动买 + 主动卖)')
    expect(since).toContain('面板打开')
    expect(domColumnHint('delta', { ...view, retention: 30 })).toContain('最近 30 秒的成交')
  })

  it('买挂单、卖挂单说明是还没成交的挂单，并区分单档与累计', () => {
    expect(domColumnHint('bids', view)).toContain('买挂单：买方每个价位上挂着、还没成交的量')
    expect(domColumnHint('bids', { ...view, depth: 'cumulative' })).toContain('从买一往下累计')
    expect(domColumnHint('asks', { ...view, depth: 'cumulative' })).toContain('从卖一往上累计')
  })

  it('主动买、主动卖按成交统计写量或笔数', () => {
    expect(domColumnHint('buys', view)).toContain('按成交量')
    expect(domColumnHint('buys', { ...view, flow: 'count' })).toContain('按成交笔数')
  })
})
