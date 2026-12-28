// SPDX-License-Identifier: AGPL-3.0-only
// 重点资讯件：断言喂给 NewsFeed 的东西画出来了（分组、钟点、原因标签、合并条数、品种），以及空、缺一路、停更的写法。
import { I18nProvider } from '@lingui/react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale, i18n } from '../../i18n/i18n'
import { eventsOf, splitTop } from '../key-news-model'
import { KeyNewsView } from './KeyNewsView'

beforeAll(() => activateLocale('zh-CN'))

const at = (clock: string) => Date.parse(`2026-12-04T${clock}:00+08:00`)
// cn.keyNews 的行：证监会那条快讯与公告各报一次，已在服务侧合成一条。
const events = eventsOf(
  [
    { id: '4', time: at('10:10'), title: '两市成交额收报 1.1 万亿元', sources: 'news:sim', count: 1, reasons: '' },
    {
      id: '3',
      time: at('10:00'),
      title: '个股封涨停',
      symbols: '605990.XSHG,004998.XSHE',
      names: ',',
      sources: 'news:sim',
      count: 1,
      reasons: '',
    },
    {
      id: '2',
      time: at('09:31'),
      firstTime: at('09:30'),
      title: '证监会发布新规！',
      summary: '正文一段',
      sources: 'news:sim,announcements:sim',
      count: 2,
      keywords: '证监会',
      reasons: 'regulation',
    },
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
  it('重点在前、更多在后，钟点、原因标签、合并条数、品种代码', () => {
    const html = render()
    expect(html.match(/class="k-news-item"/g)).toHaveLength(3)
    expect(html).toContain('data-layout="card"')
    expect(html).toMatch(/k-news-group-label[^>]*>重点<\/span><span class="k-news-group-count">2</)
    expect(html).toMatch(/k-news-group-label[^>]*>更多<\/span><span class="k-news-group-count">1</)
    expect(html).toContain('>10:00</time>')
    expect(html.match(/data-important=""/g)).toHaveLength(2)
    expect(html).toContain('<span class="k-news-tag" data-tone="warn">监管</span>')
    expect(html).toContain('<span class="k-news-tag" data-tone="neutral">自选</span>')
    expect(html).toContain('合并 2 条')
    expect(html).toContain('<span>605990</span>')
    expect(html).toContain('重点 2 · 共 3 条')
    expect(html).toContain('两市成交额收报 1.1 万亿元')
  })

  it('筛空了给清除筛选；一条都没有写原因', () => {
    expect(render({ top: [], more: [], text: '没有的词' })).toContain('清除筛选')
    expect(render({ top: [], more: [], total: 0, keyTotal: 0, reason: '没有连接提供重点资讯' })).toContain(
      '没有连接提供重点资讯',
    )
  })

  it('缺哪几家写在顶上，停更写停在几点，行照旧列着', () => {
    expect(render({ missing: ['财联社快讯', '公告'] })).toContain('财联社快讯、公告暂缺')
    const html = render({ stale: { at: at('14:32'), reason: { id: 'x', message: '东方财富快讯超时' } } })
    // StaleNote 按全局显示时区写（测试里是 UTC）：北京 14:32 是 06:32。
    expect(html).toContain('停在 06:32 · 东方财富快讯超时')
    expect(html.match(/class="k-news-item"/g)).toHaveLength(3)
    expect(render()).not.toContain('停在')
  })
})
