// SPDX-License-Identifier: AGPL-3.0-only
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { useState } from 'react'
import { msg, plural } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import { calendarMonth, type JournalStats } from '@katanaview/ledger'
import { zonedClock } from '../../time/clock'
import { useDisplayZone } from '../../time/use-display-zone'
import { Button } from '../../ui/Button'
import { IconButton } from '../../ui/IconButton'
import { formatPnlMoney, pnlClass } from '../ledger-tables/journal-view'

// 交易日历（照 ATAS X Trading Calendar，#232 实测）：月历，每周一行，左侧是周汇总（第 N 周、净盈亏、N 天），日格子写净盈亏和笔数；
// 上一月 / 下一月 / 回到本月。星期一在前。盈利日格子底色偏绿，亏损日偏红，深浅不跟金额走（金额差几个数量级，深浅没有意义）。
// 日期、周都按全局显示时区（决策记录 0023）。

// 单字的星期名跟别处的「日」「一」撞（图表设置里的「日」是 Days），加上下文分开
const WEEKDAYS = [
  msg({ message: '一', context: '星期' }),
  msg({ message: '二', context: '星期' }),
  msg({ message: '三', context: '星期' }),
  msg({ message: '四', context: '星期' }),
  msg({ message: '五', context: '星期' }),
  msg({ message: '六', context: '星期' }),
  msg({ message: '日', context: '星期' }),
] as const

export function TradingCalendar({ stats, now }: { stats: JournalStats; now: number }) {
  const { t, i18n } = useLingui()
  const clock = zonedClock(useDisplayZone())
  const current = clock.parts(now)
  const lastDay = stats.lastTradeDay
  // 默认看最后一个有交易的月份（过滤出来的数据里），没有成交就是本月；用户翻过月以后以用户的为准
  const [picked, setPicked] = useState<{ year: number; month: number } | null>(null)
  const fallback = lastDay
    ? { year: Number(lastDay.slice(0, 4)), month: Number(lastDay.slice(5, 7)) }
    : { year: current.year, month: current.month }
  const { year, month } = picked ?? fallback
  const weeks = calendarMonth(stats, year, month, clock)
  const go = (delta: number) => {
    const total = year * 12 + (month - 1) + delta
    setPicked({ year: Math.floor(total / 12), month: (total % 12) + 1 })
  }
  const isCurrent = year === current.year && month === current.month
  return (
    <section className="kc-jr-panel kc-jr-calendar" aria-label={t`交易日历`}>
      <header>
        <h4>{t`交易日历`}</h4>
        <span className="kc-jr-month" aria-live="polite">
          {t`${year} 年 ${month} 月`}
        </span>
        <span className="kc-jr-spacer" />
        <IconButton label={t`上一月`} onClick={() => go(-1)}>
          <ChevronLeft />
        </IconButton>
        <Button size="sm" disabled={isCurrent} onClick={() => setPicked({ year: current.year, month: current.month })}>
          {t`本月`}
        </Button>
        <IconButton label={t`下一月`} onClick={() => go(1)}>
          <ChevronRight />
        </IconButton>
      </header>
      <div className="kc-jr-cal-grid" role="grid" aria-label={t`${year} 年 ${month} 月`}>
        <div className="kc-jr-cal-row is-head" role="row">
          <span role="columnheader" className="kc-jr-cal-weekhead">
            {t`周汇总`}
          </span>
          {WEEKDAYS.map((name, index) => (
            <span key={index} role="columnheader">
              {i18n._(name)}
            </span>
          ))}
        </div>
        {weeks.map((week) => (
          <div key={week.index} className="kc-jr-cal-row" role="row">
            <span role="rowheader" className="kc-jr-cal-week">
              <small>{t`第 ${week.index} 周`}</small>
              <strong className={pnlClass(week.net)}>
                {week.activeDays ? formatPnlMoney(week.net, stats.currency) : '—'}
              </strong>
              <small>{t`${plural(week.activeDays, { other: '# 天' })}`}</small>
            </span>
            {week.days.map((day) => (
              <span
                key={day.day}
                role="gridcell"
                className={`kc-jr-cal-day${day.inMonth ? '' : ' is-out'}${day.net ? ` ${pnlClass(day.net) === 'is-up' ? 'has-up' : pnlClass(day.net) === 'is-down' ? 'has-down' : 'has-flat'}` : ''}`}
                title={
                  day.net
                    ? t({
                        message: `${day.day}：${formatPnlMoney(day.net, stats.currency)} ${stats.currency}，${plural(day.trades, { other: '# 笔' })}`,
                        context: 'tooltip',
                      })
                    : day.day
                }
              >
                <small>{day.date}</small>
                {day.net && (
                  <>
                    <strong className={pnlClass(day.net)}>{formatPnlMoney(day.net, stats.currency)}</strong>
                    <small>{t({ message: `${plural(day.trades, { other: '# 笔' })}`, context: '交易' })}</small>
                  </>
                )}
              </span>
            ))}
          </div>
        ))}
      </div>
    </section>
  )
}
