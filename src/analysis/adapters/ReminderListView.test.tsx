// SPDX-License-Identifier: AGPL-3.0-only
import { I18nProvider } from '@lingui/react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale, i18n } from '../../i18n/i18n'
import { reminderParams } from '../reminder-model'
import { ReminderListView } from './ReminderListView'

// 「今日重要提醒」件的结构（#2745）：读取时刻与「不是发布时间」、范围、没查完的提示、搜不到的空态、「另有 N 条」。

beforeAll(() => activateLocale('zh-CN'))

const beijing = (text: string) => Date.parse(`${text}+08:00`)
const labels = {
  severeAbnormal: '严重异常波动',
  abnormal: '异常波动',
  regulatory: '监管',
  suspend: '停牌',
  resume: '复牌',
  holdings: '增减持',
}
const rows = Array.from({ length: 95 }, (_, i) => ({
  id: String(i),
  type: i % 2 ? 'holdings' : 'regulatory',
  time: beijing('2026-12-04T09:00:00') - i * 60_000,
  symbol: '605990.XSHG',
  name: '模拟沪主板',
  title: `公告 ${i}`,
}))

const render = (props: Partial<Parameters<typeof ReminderListView>[0]> = {}) =>
  renderToStaticMarkup(
    <I18nProvider i18n={i18n}>
      <ReminderListView
        rows={rows}
        reason={null}
        stale={null}
        exchangeZone="Asia/Shanghai"
        cn
        coverage={{
          from: beijing('2026-12-03T15:00:00'),
          to: beijing('2026-12-04T10:00:00'),
          reached: beijing('2026-12-03T15:00:00'),
          complete: true,
        }}
        readAt={beijing('2026-12-04T10:00:05')}
        params={reminderParams({})}
        onParams={() => {}}
        labels={labels}
        {...props}
      />
    </I18nProvider>,
  )

describe('今日重要提醒件', () => {
  it('取全时：读取时刻写明不是发布时间、写范围起点；不出「尚不能确认」；多出来的写另有几条', () => {
    const html = render()
    expect(html).toContain('读取于')
    expect(html).toContain('12-04 10:00:05')
    expect(html).toContain('缓存读取时间，不是公告发布时间')
    expect(html).toContain('12-03 15:00')
    expect(html).not.toContain('尚不能确认')
    expect(html).toContain('另有 5 条没列出')
    expect(html).toContain('搜代码、简称、标题')
  })

  it('没取全：写查到哪一刻、尚不能确认范围内是否有当日事项', () => {
    const html = render({
      coverage: {
        from: beijing('2026-12-03T15:00:00'),
        to: beijing('2026-12-04T10:00:00'),
        reached: beijing('2026-12-04T00:00:00'),
        complete: false,
      },
    })
    expect(html).toContain('未查完：只查到 12-04 00:00，更早的（到 12-03 15:00）尚不能确认范围内是否有当日事项')
  })

  it('搜不到：空态写搜的词，写搜到 0 条', () => {
    const html = render({ params: reminderParams({ q: '复牌' }) })
    expect(html).toContain('没有搜到「复牌」')
    expect(html).toContain('搜到 0 条')
    expect(html).not.toContain('另有')
  })
})
