// SPDX-License-Identifier: AGPL-3.0-only
import { auctionCloseRows, auctionCloseSummary } from '@katanaview/market/cn-auction-close'
import { recapSessions } from '@katanaview/market/cn-recap-sessions'
import { I18nProvider } from '@lingui/react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale, i18n } from '../../i18n/i18n'
import { AuctionCloseView } from './AuctionCloseView'
import { SessionRecapView } from './SessionRecapView'

// 复盘四段与竞价对照的画法（#2704）拿最坏的真实情形压（break-ui）：午后整段没有分时、异动给不了、带 *ST 的超长简称、
// 竞价榜是空的、高开股停牌没有收盘数。数从纯函数来（同模拟源经过的那条路），不手写结论。
beforeAll(() => activateLocale('zh-CN'))
const render = (node: React.ReactNode) => renderToStaticMarkup(<I18nProvider i18n={i18n}>{node}</I18nProvider>)
const point = (minute: number, price: number) => ({ minute, price, cumAmount: minute * 10, prevCumAmount: minute * 9 })

describe('复盘四段的最坏情形（#2704）', () => {
  it('午后缺分时、异动给不了：卡照样四张，午后写「缺分时」与原因，涨停炸板不写 0', () => {
    const main = {
      symbol: '000001.XSHG',
      prevClose: 3600,
      points: [point(570, 3610), point(600, 3620), point(690, 3590), point(900, 3580)],
    }
    const day = recapSessions({ indices: [main], turnover: [main], events: null })
    const html = render(<SessionRecapView day={day} main={main} onLink={() => {}} />)
    expect(html.match(/data-session=/g)).toHaveLength(4)
    expect(html).toContain('缺分时')
    expect(html).toContain('这一段没有分时（上游缺了），不解读。')
    expect(html).not.toContain('涨停 0')
    // 全天带写着画的是哪个指数（#2704 评审）。
    expect(html).toContain('kc-recap-strip-label">上证<')
  })

  it('分时停住了：四段照旧画最后一次的数，最上面写「停在 … · 原因」（#2707 评审）', () => {
    const main = { symbol: '000001.XSHG', prevClose: 10, points: [point(570, 10), point(600, 10.1)] }
    const day = recapSessions({ indices: [main], turnover: [main], events: null })
    const stale = { at: Date.parse('2026-12-04T14:32:00+08:00'), reason: { id: 'x', message: '上游超时' } }
    const html = render(<SessionRecapView day={day} main={main} onLink={() => {}} stale={stale} />)
    expect(html).toContain('上游超时')
    expect(html.match(/data-session=/g)).toHaveLength(4)
  })

  it('一点分时都没有：写原因，不画假的线', () => {
    const main = { symbol: '000001.XSHG', prevClose: null, points: [] }
    const html = render(
      <SessionRecapView
        day={recapSessions({ indices: [main], turnover: [], events: [] })}
        main={main}
        onLink={() => {}}
      />,
    )
    expect(html).toContain('这一天还没有分时')
    expect(html).not.toContain('<path')
  })

  it('涨速里带 *ST 的超长简称：名字截断、全名在悬停提示里', () => {
    const main = { symbol: '000001.XSHG', prevClose: 10, points: [point(570, 10), point(600, 10.1)] }
    const long = '*ST 长江投资控股集团股份'
    const day = recapSessions({
      indices: [main],
      turnover: [main],
      events: [{ second: 34_000, kind: 'rocket', symbol: '600119.XSHG', name: long, changePercent: 5.123456 }],
    })
    const html = render(<SessionRecapView day={day} main={main} onLink={() => {}} />)
    expect(html).toContain(`title="${long}"`)
    expect(html).toContain('kc-recap-name')
  })
})

describe('竞价 vs 收盘的最坏情形（#2704）', () => {
  it('竞价榜是空的：写「这一天没有竞价数据」，汇总写「—」，不写 0%', () => {
    const rows = auctionCloseRows({ auction: [], close: new Map(), limitUp: new Set(), limit: 60 })
    const html = render(<AuctionCloseView rows={rows} summary={auctionCloseSummary(rows)} onLink={() => {}} />)
    expect(html).toContain('这一天没有竞价数据')
    expect(html).not.toContain('0.00%')
  })

  it('高开股停牌（没有收盘数）：那一行的差值写「—」，汇总写出几只没算进平均', () => {
    const rows = auctionCloseRows({
      auction: [
        { symbol: '600001.XSHG', name: '*ST 长江投资控股集团股份', changePercent: 4.99, amount: 1e8 },
        { symbol: '600002.XSHG', name: '甲', changePercent: 2, amount: 2e8 },
      ],
      close: new Map([['600002.XSHG', 3]]),
      limitUp: null,
      limit: 60,
    })
    const html = render(<AuctionCloseView rows={rows} summary={auctionCloseSummary(rows)} onLink={() => {}} />)
    expect(html).toContain('1 只高开股没有收盘数')
  })

  it('收盘没涨停的那一格留白，不写「—」（「—」是取不到）；涨停的写「涨停」', () => {
    const rows = auctionCloseRows({
      auction: [
        { symbol: '600001.XSHG', name: '甲', changePercent: 2, amount: 2e8 },
        { symbol: '600002.XSHG', name: '乙', changePercent: 3, amount: 1e8 },
      ],
      close: new Map([
        ['600001.XSHG', 1],
        ['600002.XSHG', 10],
      ]),
      limitUp: new Set(['600002.XSHG']),
      limit: 60,
    })
    const html = render(<AuctionCloseView rows={rows} summary={auctionCloseSummary(rows)} onLink={() => {}} />)
    expect(html).toContain('涨停</span>')
    expect(html).not.toContain('>—<')
  })

  it('输入表停住了（定时重取失败、query 保留旧行）：照旧画旧数，最上面写「停在 … · 原因」（#2707 评审）', () => {
    const rows = auctionCloseRows({
      auction: [{ symbol: '600002.XSHG', name: '甲', changePercent: 2, amount: 2e8 }],
      close: new Map([['600002.XSHG', 3]]),
      limitUp: null,
      limit: 60,
    })
    const stale = { at: Date.parse('2026-12-04T14:32:00+08:00'), reason: { id: 'x', message: '上游超时' } }
    const html = render(
      <AuctionCloseView rows={rows} summary={auctionCloseSummary(rows)} onLink={() => {}} stale={stale} />,
    )
    expect(html).toContain('上游超时')
    expect(html).toContain('kc-stale-note')
    expect(html.indexOf('kc-stale-note')).toBeLessThan(html.indexOf('kc-auction-close-stats'))
  })
})
