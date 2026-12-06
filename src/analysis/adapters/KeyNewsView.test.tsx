// SPDX-License-Identifier: AGPL-3.0-only
// 重点资讯件的结构（#2712）：首屏卡片带时间、来源、原因标签、品种（名字加涨跌，涨跌按 pnl 色），「更多」一行一条；筛空了给「清除筛选」。
import { keyNews, splitTop, type NewsItem } from '@katanaview/market/cn-key-news'
import { I18nProvider } from '@lingui/react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale, i18n } from '../../i18n/i18n'
import { twoWays } from '../key-news-catalog'
import { tableData } from '../table-rows'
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
            ['605990.XSHG', { name: '模拟沪主板' }],
            ['004998.XSHE', { name: '模拟深主板' }],
          ])
        }
        zone="Asia/Shanghai"
        now={at('15:30')}
        onSymbol={() => undefined}
        {...extra}
      />
    </I18nProvider>,
  )

describe('重点资讯件', () => {
  // 画法是 KatanaUI 的 NewsFeed（#2717 迁移）：这里断言我们喂给它的东西画出来了，不测件自己的样子。
  it('NewsFeed 里：重点在前、更多在后，钟点、来源、原因标签、合并条数与另见来源、品种代码', () => {
    const html = render()
    expect(html.match(/class="k-news-item"/g)).toHaveLength(3)
    expect(html).toContain('data-layout="card"')
    // 分组小标题与条数。
    expect(html).toMatch(/k-news-group-label[^>]*>重点<\/span><span class="k-news-group-count">2</)
    expect(html).toMatch(/k-news-group-label[^>]*>更多<\/span><span class="k-news-group-count">1</)
    // 时间写当天钟点；重点有件的重点标记。
    expect(html).toContain('>10:00</time>')
    expect(html.match(/data-important=""/g)).toHaveLength(2)
    expect(html).toContain('<span class="k-news-tag" data-tone="warn">监管</span>')
    expect(html).toContain('<span class="k-news-tag" data-tone="neutral">自选</span>')
    expect(html).toContain('合并 2 条')
    expect(html).toContain('<span>605990</span>')
    expect(html).toContain('重点 2 · 共 3 条')
    // 普通的那条在「更多」里、没有重点标记。
    expect(html).toContain('两市成交额收报 1.1 万亿元')
  })

  it('筛空了写原因并给清除筛选；一条都没有写快讯的原因', () => {
    expect(render({ top: [], more: [], text: '没有的词' })).toContain('清除筛选')
    expect(render({ top: [], more: [], total: 0, keyTotal: 0, reason: '没有连接提供财经快讯' })).toContain(
      '没有连接提供财经快讯',
    )
  })

  // #2717 评审：两路定时重取失败时表还是上一次的、附 stale；界面分别写快讯、公告停在几点、为什么，行照旧列着。
  it('两路各自的停更：取表的 stale 一路传到界面，分开写停在几点与原因', () => {
    const table = (dataset: string, at: string, message: string) =>
      tableData({
        dataset,
        rows: [{ id: '1', time: at0, title: 't' }],
        stale: { at: Date.parse(`2026-12-04T${at}:00+08:00`), reason: { id: message, message } },
      })
    const at0 = Date.parse('2026-12-04T09:00:00+08:00')
    const { stale, partial } = twoWays(
      table('cn.news', '14:32', '东方财富快讯超时'),
      table('cn.announcements', '13:05', '巨潮返回 503'),
    )
    expect(partial).toBeNull()
    const html = render({ stale })
    // StaleNote 按全局显示时区写（测试里是 UTC）：北京 14:32 是 06:32。
    expect(html).toContain('停在 06:32 · 快讯：东方财富快讯超时')
    expect(html).toContain('停在 05:05 · 公告：巨潮返回 503')
    // 停住的那一路行照旧列着。
    expect(html.match(/class="k-news-item"/g)).toHaveLength(3)
    // 没停的不写。
    const fresh = twoWays(tableData({ dataset: 'cn.news', rows: [] }), null)
    expect(render({ stale: fresh.stale })).not.toContain('停在')
  })
})
