// SPDX-License-Identifier: AGPL-3.0-only
// 今日重要提醒件（#2745）：头一行的答案、没查完的写法、时刻的写法、喂给 NewsFeed 的分组与标签，以及空与取不到。
import { I18nProvider } from '@lingui/react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale, i18n } from '../../i18n/i18n'
import { reminderParams, remindersOf } from '../reminder-model'
import { ReminderListView } from './ReminderListView'

beforeAll(() => activateLocale('zh-CN'))

const at = (text: string) => Date.parse(`${text}+08:00`)
const NOW = at('2026-12-22T09:00:00.500')
const row = (id: string, type: string, code: string, name: string, title: string, time: string) => ({
  id,
  type,
  symbol: code,
  name,
  title,
  time: at(time),
  url: `http://static.cninfo.com.cn/finalpage/${id}.PDF`,
})
const items = remindersOf(
  [
    row('5', 'regulatory', '300872.XSHE', '天阳科技', '关于收到《行政处罚事先告知书》的公告', '2026-12-22T00:00:00'),
    row('4', 'suspend', '605990.XSHG', '模拟沪主板', '停牌公告', '2026-12-22T08:30:00'),
    row('3', 'delisting', '000826.XSHE', '*ST启环', '关于公司股票可能被终止上市的公告', '2026-12-21T18:20:00'),
    row('2', 'increase', '159999', '模拟中证全指半导体产品与设备联接基金', '增持本基金的公告', '2026-12-18T17:05:00'),
  ],
  { watchlist: ['000826.XSHE'], holdings: [] },
)
const coverage = { from: at('2026-12-18T15:00:00'), to: NOW, reached: at('2026-12-18T15:00:00'), complete: true }
type Props = Parameters<typeof ReminderListView>[0]
const render = (extra: Partial<Props> = {}) =>
  renderToStaticMarkup(
    <I18nProvider i18n={i18n}>
      <ReminderListView
        items={items}
        hasMine
        coverage={{ ...coverage, scanned: 1535 }}
        readAt={NOW}
        paging={false}
        params={reminderParams({})}
        onParams={() => undefined}
        zone="Asia/Shanghai"
        reason={null}
        stale={null}
        onSymbol={() => undefined}
        {...extra}
      />
    </I18nProvider>,
  )
const text = (html: string) => html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ')
const times = (html: string) => [...html.matchAll(/class="k-news-time"[^>]*>([^<]*)</g)].map((match) => match[1])

describe('今日重要提醒件', () => {
  it('头一行先答：几件要当心、我的票几件、共几件；下面写读取时刻、从哪一刻起、看了多少条', () => {
    const html = text(render())
    expect(html).toContain('2 条需留意 我的个股 1 条 共 4 条')
    expect(html).toContain('09:00 更新 12-18 15:00 以来 共查 1,535 条公告')
    expect(html).not.toContain('没有查完')
    // 选了交易日：那一整天。
    const day = { ...coverage, from: at('2026-12-18T00:00:00'), scanned: 9 }
    expect(text(render({ coverage: day }))).toContain('09:00 更新 12-18 全天')
    expect(text(render({ hasMine: false }))).not.toContain('我的个股 1 条')
  })

  it('没查完：条数写成「2+」，写明只查到哪一刻、更早的不能确认', () => {
    const partial = { ...coverage, reached: at('2026-12-21T18:20:00'), complete: false, scanned: 900 }
    const html = text(render({ coverage: partial }))
    expect(html).toContain('2+ 条需留意')
    expect(html).toContain('没有查完：只查到 12-21 18:20，更早的（到 12-18 15:00）还不能确认有没有。')
    expect(text(render({ coverage: partial, paging: true }))).toContain(
      '还在往前查，每分钟更新一次：已查到 12-21 18:20',
    )
  })

  it('按类别分组：自己的票置顶、带类别与「自选」；其余类别写在组头上，行里不重复；标题链到原文', () => {
    const html = render()
    const groups = [...html.matchAll(/data-group="([^"]*)"/g)].map((match) => match[1])
    expect(groups).toEqual(['mine', 'regulatory', 'suspend', 'increase'])
    expect([...html.matchAll(/class="k-news-tag"[^>]*>([^<]*)</g)].map((match) => match[1])).toEqual([
      '退市风险',
      '自选',
    ])
    expect(html).toContain('href="http://static.cninfo.com.cn/finalpage/5.PDF" target="_blank"')
  })

  it('时刻：昨天写「昨」加钟点，只写了日子的写日子、不写 00:00，今天写钟点，更早的写日子', () => {
    expect(times(render())).toEqual(['昨 18:20', '今天', '08:30', '12-18'])
    // 按天分组时日子在组头上。
    const flat = render({ params: reminderParams({ grouped: false }) })
    expect(times(flat)).toEqual(['08:30', '—', '18:20', '17:05'])
    expect(text(flat)).toContain('今天 12-22 2')
  })

  it('晚上看：上游记到明天的写明天的日子，不写成此刻的钟点', () => {
    const evening = at('2026-12-21T20:05:00.300')
    expect(times(render({ readAt: evening }))).toEqual(['18:20', '12-22', '12-22', '12-18'])
  })

  it('长简称截断；认不出交易所的没有代码钮', () => {
    const html = render()
    expect(html).toContain('模拟中证全指半导…')
    expect(html).not.toContain('159999')
  })

  it('没有提醒、没查完时没有、取不到、筛空了，写法各不相同', () => {
    expect(text(render({ items: [] }))).toContain('这段时间没有要提醒的公告')
    expect(text(render({ items: [], coverage: { ...coverage, complete: false, scanned: 0 } }))).toContain(
      '已查到的公告里还没有需要提醒的',
    )
    const failed = text(render({ items: [], coverage: null, readAt: null, reason: '巨潮资讯：请求超时' }))
    expect(failed).toContain('请求超时')
    expect(failed).not.toContain('没有要提醒')
    const none = text(render({ params: reminderParams({ q: '没有的' }) }))
    expect(none).toContain('没有符合筛选的提醒')
    expect(none).toContain('筛出 0 / 4 条')
  })
})
