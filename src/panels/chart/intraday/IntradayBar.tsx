// SPDX-License-Identifier: AGPL-3.0-only
import { Button } from '@katana-ui/react'
import { Trans, useLingui } from '@lingui/react/macro'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { intlLocale } from '../../../i18n/intl-locale'
import { Segmented } from '../../../ui/Segmented'
import type { PanelContext } from '../../kit/types'
import { INTRADAY_DAY_CHOICES, intradayDaysOf, shortDay, weekdayNames } from './intraday-days'
import { useIntradayView } from './intraday-view'

// 分时模式下图下方那一条（K16，#2671）：区间快捷键（1D 5D…）在分时里没有意义，换成分时自己的三样：
// 看几天（1 / 3 / 5 / 10 / 20 日，TSP 的多日分时同样放在分时图头上）、往前 / 往后一个交易日、回到今天（看的不是最近一个交易日时才有）。
// 改动都走 ctx.dispatch：交易日（tradeDate）带同步通道，同组的日线图跟着高亮那一天。

export function IntradayBar({ ctx }: { ctx: PanelContext }) {
  const { t } = useLingui()
  const view = useIntradayView(ctx.instance.id)
  const wanted = String(intradayDaysOf(ctx.settings.intradayDays))
  const setDate = (date: string | null) => ctx.dispatch({ type: 'set', key: 'tradeDate', value: date ?? '' })
  const names = weekdayNames(intlLocale())
  const days = view?.days ?? []
  const year = view?.dates[view.dates.length - 1]?.slice(0, 4)
  const first = days[0]
  const last = days[days.length - 1]
  // 一天写「12-04 周五」；几天写「12-02 至 12-04」（不带星期：窄格里放得下，星期在图上每天的标签里有）。
  const span =
    first && last
      ? first.date === last.date
        ? shortDay(last.date, names, year)
        : t`${shortDay(first.date, [], year)} 至 ${shortDay(last.date, [], year)}`
      : view?.target
        ? shortDay(view.target, names, year)
        : null
  return (
    <div className="kc-range-bar kc-intraday-bar" role="group" aria-label={t`分时`}>
      <span className="kc-intraday-name">
        <Trans>分时</Trans>
      </span>
      <Segmented
        size="sm"
        label={t`分时天数`}
        value={wanted}
        options={INTRADAY_DAY_CHOICES.map((days) => [String(days), t`${days}日`] as const)}
        onValue={(value) => ctx.dispatch({ type: 'set', key: 'intradayDays', value })}
      />
      <span className="kc-range-sep" aria-hidden="true" />
      <Button
        variant="icon"
        size="icon"
        className="kc-range-btn kc-intraday-step"
        aria-label={t`前一个交易日`}
        title={t({ message: '前一个交易日', context: 'tooltip' })}
        disabled={view?.prev === undefined}
        onClick={() => view?.prev && setDate(view.prev)}
      >
        <ChevronLeft />
      </Button>
      <span className="kc-intraday-date" aria-live="polite">
        {span ?? '—'}
      </span>
      <Button
        variant="icon"
        size="icon"
        className="kc-range-btn kc-intraday-step"
        aria-label={t`后一个交易日`}
        title={t({ message: '后一个交易日', context: 'tooltip' })}
        disabled={view?.next === undefined}
        onClick={() => view?.next !== undefined && setDate(view.next)}
      >
        <ChevronRight />
      </Button>
      {view?.target && (
        <Button variant="ghost" size="sm" className="kc-range-btn kc-intraday-today" onClick={() => setDate(null)}>
          <Trans>回到今天</Trans>
        </Button>
      )}
    </div>
  )
}
