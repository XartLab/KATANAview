// SPDX-License-Identifier: AGPL-3.0-only
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { CalendarHeatmap } from '@katana-ui/react/quant'
import { useState } from 'react'
import { msg, plural } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import { calendarMonth, D, dayKey, formatSignedMoney, moneyPlaces, ZERO, type JournalStats } from '@katanaview/ledger'
import { zonedClock } from '../../time/clock'
import { useDisplayZone } from '../../time/use-display-zone'
import { Button } from '../../ui/Button'
import { IconButton } from '../../ui/IconButton'
import { formatPnlMoney, pnlClass } from '../ledger-tables/journal-view'

// 交易日历（#232）：日期、周汇总都按显示时区（决策记录 0023），热力图与笔数、胜率共用同一份过滤后的日历。
// 单字的星期名跟别处的「日」「一」撞（图表设置里的「日」是 Days），加上下文分开
const WEEKDAYS = [
  msg({ message: '日', context: '星期' }),
  msg({ message: '一', context: '星期' }),
  msg({ message: '二', context: '星期' }),
  msg({ message: '三', context: '星期' }),
  msg({ message: '四', context: '星期' }),
  msg({ message: '五', context: '星期' }),
  msg({ message: '六', context: '星期' }),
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
  const [selected, setSelected] = useState('')
  const go = (delta: number) => {
    setSelected('')
    const total = year * 12 + (month - 1) + delta
    setPicked({ year: Math.floor(total / 12), month: (total % 12) + 1 })
  }
  const isCurrent = year === current.year && month === current.month
  const today = dayKey(current)
  const monthKey = `${year}-${String(month).padStart(2, '0')}`
  const byDay = new Map(stats.days.map((day) => [day.day, day]))
  const total = weeks.reduce((sum, week) => sum.plus(week.net), ZERO)
  // 热力图只收 number。先按台账规则舍入，避免二进制浮点把半分两侧的金额合并。未知币种沿用 formatAmount 的 8 位。
  const places = moneyPlaces(stats.currency) ?? 8
  const days = weeks.flatMap((week) =>
    week.days
      .filter((day) => day.inMonth)
      .map((day) => ({
        date: day.day,
        value: day.net?.decimalPlaces(places, D.ROUND_HALF_EVEN).toNumber() ?? null,
        events: day.net ? [{ label: t({ message: `${plural(day.trades, { other: '# 笔' })}`, context: '交易' }) }] : [],
      })),
  )
  const formatValue = (value: number) => formatSignedMoney(String(value), stats.currency)
  // 按月内最长的金额和笔数给格子留宽度，窄面板横滚，金额不裁掉。
  const digits = Math.max(
    ...weeks.map((week) => formatPnlMoney(week.net, stats.currency).length),
    ...days.map((day) =>
      Math.max(day.value === null ? 0 : formatValue(day.value).length, day.events[0]?.label.length ?? 0),
    ),
  )
  const describe = (date: string) => {
    const day = byDay.get(date)
    return day
      ? t({
          message: `${day.day}：${formatPnlMoney(day.net, stats.currency)} ${stats.currency}，${plural(day.trades, { other: '# 笔' })}，盈利 ${day.wins} 笔`,
          context: 'tooltip',
        })
      : date
  }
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
        <Button size="sm" disabled={isCurrent} onClick={() => go((current.year - year) * 12 + current.month - month)}>
          {t`本月`}
        </Button>
        <IconButton label={t`下一月`} onClick={() => go(1)}>
          <ChevronRight />
        </IconButton>
      </header>
      <div className="kc-jr-cal-grid" style={{ ['--jr-cal-width' as string]: `calc(${digits}ch + 8px)` }}>
        <CalendarHeatmap
          days={days}
          month={monthKey}
          today={today}
          weekStart={1}
          weekdayLabels={WEEKDAYS.map((name) => i18n._(name))}
          monthLabels={[]}
          weekLabel={() => ''}
          closedLabel={t`休`}
          label={t`${year} 年 ${month} 月`}
          formatValue={formatValue}
          describe={describe}
          total={
            weeks.some((week) => week.activeDays)
              ? { text: t`全月 ${formatPnlMoney(total, stats.currency)} ${stats.currency}`, value: total.toNumber() }
              : undefined
          }
          actionLabels={{ group: t`图表操作`, table: t`表格视图`, exportCsv: t`导出 CSV`, fullscreen: t`全屏` }}
          tableHeads={{ date: t`日期`, value: t`净盈亏` }}
          onSelect={setSelected}
        />
        {/* KatanaUI 0.8 的月历只给周序号和日金额，周汇总、笔数和胜率与原件共用网格，不拦截鼠标和键盘。 */}
        <div className="kc-jr-cal-summary">
          <span>{t`周汇总`}</span>
          {weeks.map((week) => (
            <div key={week.index} className="kc-jr-cal-row">
              <span className={`kc-jr-cal-week${week.activeDays ? '' : ' is-idle'}`}>
                <small>{t`第 ${week.index} 周`}</small>
                {week.activeDays > 0 && (
                  <>
                    <strong className={pnlClass(week.net)}>{formatPnlMoney(week.net, stats.currency)}</strong>
                    <small>{t`${plural(week.activeDays, { other: '# 天' })}`}</small>
                  </>
                )}
              </span>
              {week.days.map((day) => (
                <span key={day.day} className="kc-jr-cal-count" aria-hidden="true">
                  {day.trades > 0 && (
                    <>
                      {t({ message: `${plural(day.trades, { other: '# 笔' })}`, context: '交易' })}
                      <span className="kc-jr-cal-hit">
                        <i style={{ width: `${((byDay.get(day.day)?.wins ?? 0) / day.trades) * 100}%` }} />
                      </span>
                    </>
                  )}
                </span>
              ))}
            </div>
          ))}
        </div>
      </div>
      {selected.startsWith(monthKey) && <output>{describe(selected)}</output>}
    </section>
  )
}
