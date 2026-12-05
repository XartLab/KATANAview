// SPDX-License-Identifier: AGPL-3.0-only
// 重点资讯件的结构（#2712）：首屏卡片带时间、来源、原因标签、品种（名字加涨跌，涨跌按 pnl 色），「更多」一行一条；筛空了给「清除筛选」。
import { keyNews, splitTop, type NewsItem } from '@katanaview/market/cn-key-news'
import { I18nProvider } from '@lingui/react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale, i18n } from '../../i18n/i18n'
import { KeyNewsView } from './KeyNewsView'

beforeAll(() => activateLocale('zh-CN'))

const at = (clock: string) => Date.parse(`2026-12-04T${clock}:00+08:00`)
const item = (id: string, clock: string, title: string, extra: Partial<NewsItem> = {}): NewsItem => ({
  id,
  time: at(clock),
  title,
  summary: '',
  flagged: false,
  symbols: [],
  source: 'news:sim',
  ...extra,
})
const events = keyNews(
  [
    item('1', '09:30', '证监会发布新规', { summary: '正文一段' }),
    item('2', '09:31', '证监会发布新规！', { source: 'announcements:sim' }),
    item('3', '10:00', '个股封涨停', { symbols: ['605990.XSHG', '004998.XSHE'] }),
    item('4', '10:10', '两市成交额收报 1.1 万亿元'),
  ],
  { watchlist: ['605990.XSHG'], holdings: [] },
)
const { top, more } = splitTop(events)
const sources = [
  { id: 'news:sim', label: '模拟快讯' },
  { id: 'announcements:sim', label: '模拟公告' },
]
const render = (extra: Partial<Parameters<typeof KeyNewsView>[0]> = {}) =>
  renderToStaticMarkup(
    <I18nProvider i18n={i18n}>
      <KeyNewsView
        top={top}
        more={more}
        total={events.length}
        keyTotal={top.length}
        sources={sources}
        filters={{ sources: [], keyOnly: false, mineOnly: false }}
        onFilters={() => undefined}
        text=""
        onText={() => undefined}
        facts={
          new Map([
            ['605990.XSHG', { name: '模拟沪主板', change: 10 }],
            ['004998.XSHE', { name: '模拟深主板', change: -1.5 }],
          ])
        }
        zone="Asia/Shanghai"
        onSymbol={() => undefined}
        {...extra}
      />
    </I18nProvider>,
  )

describe('重点资讯件', () => {
  it('首屏卡片：时间、来源、原因、品种涨跌；合并的写几条几家', () => {
    const html = render()
    expect(html.match(/class="kc-kn-card"/g)).toHaveLength(2)
    expect(html).toContain('<time class="kc-kn-time">10:00</time>')
    expect(html).toContain('>模拟沪主板</span><span class="kc-kn-symbol-change is-up">+10.00%</span>')
    expect(html).toContain('<span class="kc-kn-symbol-change is-down">-1.50%</span>')
    expect(html).toContain('class="kc-kn-tag is-regulation" title="标题含：证监会">监管</span>')
    expect(html).toContain('class="kc-kn-tag is-watchlist">自选</span>')
    expect(html).toContain('合并 2 条 · 2 家来源')
    expect(html).toContain('重点 2 · 共 3 条')
    // 普通的那条进「更多」。
    expect(html).toContain('更多 · 1')
    expect(html).toContain('两市成交额收报 1.1 万亿元')
  })

  it('筛空了写原因并给清除筛选；一条都没有写快讯的原因', () => {
    expect(render({ top: [], more: [], text: '没有的词' })).toContain('清除筛选')
    expect(render({ top: [], more: [], total: 0, keyTotal: 0, reason: '没有连接提供财经快讯' })).toContain(
      '没有连接提供财经快讯',
    )
  })
})
