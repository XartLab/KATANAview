// SPDX-License-Identifier: AGPL-3.0-only
import { EventCalendar, type CalendarItem, type EventCalendarLabels } from '@katana-ui/react/quant'
import { useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import { localZoneName } from '../../time/zone'
import { useDisplayZone } from '../../time/use-display-zone'

/** Calendar 件的画法：KatanaUI 的 EventCalendar（按周翻、按日列经济事件，实际 / 预期 / 前值三列）。只传经济事件；财报、分红、新股的页签在数据集到位前没有数据。 */
export function EventCalendarView({ events }: { events: readonly Extract<CalendarItem, { importance: 1 | 2 | 3 }>[] }) {
  const { t, i18n } = useLingui()
  const zone = useDisplayZone()
  const [now] = useState(() => Date.now())
  const labels: EventCalendarLabels = {
    list: t`事件日历`,
    empty: t`这一天没有事件`,
    nav: { today: t`今天`, prevWeek: t`上一周`, nextWeek: t`下一周`, pickDate: t`选日期`, week: t`周` },
    categoryGroup: t`类别`,
    category: { economic: t`经济`, earnings: t`财报`, dividends: t`分红`, ipo: t`新股` },
    highOnly: t`只看重要`,
    economicCategory: {
      label: t`经济类别`,
      all: t`全部`,
      items: {
        bonds: t`债券`,
        business: t`企业`,
        consumer: t`消费`,
        gdp: t`GDP`,
        government: t`政府`,
        health: t`健康`,
        housing: t`住房`,
        labor: t`就业`,
        money: t`货币`,
        prices: t`物价`,
        trade: t`贸易`,
        taxes: t`税收`,
      },
    },
    countries: {
      all: t`全部国家`,
      count: (n) => t`${n} 个国家`,
      title: t`国家与地区`,
      search: t`搜索国家`,
      entireWorld: t`全球`,
      top: t`常用`,
      empty: t`没有匹配的国家`,
      otherGroup: t`其他`,
      cancel: t`取消`,
      apply: t`应用`,
    },
    today: t`今天`,
    now: t`现在`,
    importance: (level) => t`重要程度 ${level}`,
    columns: { actual: t`实际`, forecast: t`预期`, previous: t`前值` },
    earningsColumns: {
      epsEstimate: t`每股收益预期`,
      epsActual: t`每股收益实际`,
      epsSurprise: t`每股收益超预期`,
      revenueEstimate: t`营收预期`,
      revenueActual: t`营收实际`,
      revenueSurprise: t`营收超预期`,
      marketCap: t`市值`,
    },
    dividendColumns: { amount: t`每股分红`, yield: t`股息率`, payDate: t`派息日` },
    ipoColumns: {
      exchange: t`交易所`,
      priceRange: t`发行价区间`,
      shares: t`股数`,
      dealSize: t`募资额`,
      status: t`状态`,
    },
    session: { before: t`盘前`, during: t`盘中`, after: t`盘后` },
    countdown: (minutes) => t`${minutes} 分钟后`,
    dayTitle: (day) => day,
    count: (n) => t`${n} 件`,
    detail: {
      description: t`说明`,
      source: t`来源`,
      history: t`历史值`,
      historyLabel: (n) => t`最近 ${n} 次`,
      nextRelease: t`下次发布`,
    },
    rowActions: t`行操作`,
    rowMenu: t`行菜单`,
  }
  return (
    <EventCalendar
      events={events}
      labels={labels}
      now={now}
      timeZone={zone === 'local' ? localZoneName() : zone === 'utc' ? 'UTC' : zone}
      locale={i18n.locale}
    />
  )
}
