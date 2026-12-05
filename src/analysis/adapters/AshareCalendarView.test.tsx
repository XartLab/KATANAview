// SPDX-License-Identifier: AGPL-3.0-only
import { parseCalendarRows } from '@katanaview/market/cn-calendar'
import { querySimCnCalendar } from '@katanaview/market/sim'
import { I18nProvider } from '@lingui/react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale, i18n } from '../../i18n/i18n'
import { calendarShown, DAY_ROWS } from '../calendar-model'
import { AshareCalendarView } from './AshareCalendarView'

// A 股日历件（#2711）：拿模拟源的一整份事件（2026-09-30 晚上看，国庆休市，次日 10-08）渲染成字符串，查用户看得见的结构。

beforeAll(() => activateLocale('zh-CN'))

const clock = { now: () => Date.parse('2026-09-30T12:00:00Z') }
const watched = new Set(['605990.XSHG'])

async function render(extra: Partial<Parameters<typeof AshareCalendarView>[0]> = {}) {
  const events = parseCalendarRows((await querySimCnCalendar(clock, {})).rows)
  return renderToStaticMarkup(
    <I18nProvider i18n={i18n}>
      <AshareCalendarView
        events={events}
        asOf="2026-09-30"
        replay={false}
        watched={watched}
        mode="full"
        view="list"
        onView={() => {}}
        kinds={[]}
        only={[]}
        onLink={() => {}}
        {...extra}
      />
    </I18nProvider>,
  )
}

const count = (html: string, needle: string) => html.split(needle).length - 1

describe('A 股日历件', () => {
  it('列表：次日一组先列 40 件、写出另有几件；自选那件排第一、带「自选」旗标与占比', async () => {
    const html = await render()
    expect(html).toContain('次日 10-08 周四')
    expect(html).toContain('另有 3 件，再显示 3 件')
    const nextDay = html.slice(html.indexOf('10-08 周四</span>'))
    const firstRow = nextDay.slice(nextDay.indexOf('kc-acal-row'), nextDay.indexOf('</li>'))
    expect(firstRow).toContain('is-watched')
    expect(firstRow).toContain('模拟沪主板')
    expect(firstRow).toContain('占流通 18%')
    // 109% 与不到 0.01% 的解禁都写得出来，不写成 0。
    expect(html).toContain('占流通 109%')
    expect(html).toContain('占流通 &lt;0.01%')
  })

  it('次日模式：只有次日那一天、不画组头与周视图切换，零条的类别药丸不摆', async () => {
    const html = await render({ mode: 'next' })
    expect(count(html, 'class="kc-acal-day"')).toBe(1)
    expect(html).not.toContain('kc-acal-day-head')
    expect(html).not.toContain('aria-label="视图"')
    expect(html).not.toContain('财报披露')
  })

  it('只看自选与类别筛选：没有的写原因，不留空白', async () => {
    const only = await render({ only: ['watched'] })
    expect(count(only, 'kc-acal-row is-watched')).toBe(count(only, '<li class="kc-acal-row'))
    expect(count(only, 'kc-acal-row is-watched')).toBe(2)
    const none = await render({ events: [], mode: 'next' })
    expect(none).toContain('次日 10-08 周四 没有事件')
  })

  it('周视图：默认翻到次日那一周，休市的日子写休市', async () => {
    const html = await render({ view: 'week' })
    expect(html).toContain('10-05 – 10-09')
    expect(count(html, '休市')).toBeGreaterThanOrEqual(3)
    expect(html).toMatch(/另有 \d+ 件 · 看列表/)
  })

  it('一天先列几件、再显示一次加几件', () => {
    expect(calendarShown(10, 0)).toBe(10)
    expect(calendarShown(4707, 0)).toBe(DAY_ROWS.first)
    expect(calendarShown(4707, 2)).toBe(DAY_ROWS.first + 2 * DAY_ROWS.more)
  })
})
