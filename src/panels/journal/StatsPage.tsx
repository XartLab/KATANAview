// SPDX-License-Identifier: AGPL-3.0-only
import { useCallback, useMemo, useState } from 'react'
import { msg } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import { formatMoneyAmount, type JournalStats, type Tag } from '@katanaview/ledger'
import { Segmented } from '../../ui/Segmented'
import { AdvancedStats } from './AdvancedStats'
import { CategoryChart } from './CategoryChart'
import { MistakeStatsTable } from './MistakeStatsTable'
import { performanceBars, type CurveMode } from '../ledger-tables/journal-view'
import { PerformanceChart } from './PerformanceChart'
import { StatCards } from './StatCards'
import { TradingCalendar } from './TradingCalendar'
import type { TripRow } from './trips-view'

// 统计页（照 ATAS X Trading Journal 的 Statistics，#232 实测）：卡片、绩效曲线、交易日历、按品种盈亏、按品种成交额占比、
// 按小时、按星期、按错误类型（#577，按「一笔」算，数据是 trips）、高级统计。数据来自已经过滤好的行（ledger/journal-stats.ts 算），这里只摆。

const percent = (value: number) => `${value.toFixed(1)}%`
const WEEKDAY_NAMES = [msg`周一`, msg`周二`, msg`周三`, msg`周四`, msg`周五`, msg`周六`, msg`周日`] as const
const CURVE_MODES = [
  ['cumulative', msg`累计`],
  ['daily', msg`每日`],
] as const

export function StatsPage({
  stats,
  now,
  annualDays,
  trips,
  tags,
}: {
  stats: JournalStats
  now: number
  annualDays: number
  /** 「交易」页同一条过滤行过滤后的笔（按错误类型那张表用）。 */
  trips: readonly TripRow[]
  tags: readonly Tag[]
}) {
  const { t, i18n } = useLingui()
  const [mode, setMode] = useState<CurveMode>('cumulative')
  const bars = useMemo(() => performanceBars(stats.dailyCurve, mode), [stats.dailyCurve, mode])
  const unit = stats.currency
  const { hours, weekdays, symbols, allocation } = useMemo(() => {
    const symbolName = (instrument: string) =>
      instrument.includes('@') ? instrument.slice(0, instrument.lastIndexOf('@')) : instrument
    const totalNotional = stats.bySymbol.reduce((sum, s) => sum + s.notional.toNumber(), 0)
    return {
      hours: stats.byHour.map((h) => ({ id: String(h.hour), label: String(h.hour), value: h.net.toNumber() })),
      weekdays: stats.byWeekday.map((d) => ({
        id: String(d.weekday),
        label: i18n._(WEEKDAY_NAMES[d.weekday]),
        value: d.net.toNumber(),
      })),
      symbols: stats.bySymbol.map((s) => ({
        id: s.instrument,
        label: symbolName(s.instrument),
        value: s.net.toNumber(),
      })),
      allocation: stats.bySymbol
        .map((s) => ({
          id: s.instrument,
          label: symbolName(s.instrument),
          value: totalNotional ? (s.notional.toNumber() / totalNotional) * 100 : 0,
        }))
        .sort((a, b) => b.value - a.value),
    }
  }, [stats, i18n])
  // 占比：成交额是各品种自己的计价币；这一组里计价币不一样时占比没有意义，不画
  const currencies = new Set(stats.bySymbol.map((s) => s.notionalCurrency))
  const money = useCallback((value: number) => formatMoneyAmount(String(value), unit), [unit])

  return (
    <div className="kc-jr-stats">
      <StatCards stats={stats} />
      <section className="kc-jr-panel" aria-label={t`绩效曲线`}>
        <header>
          <h4>{t`绩效曲线`}</h4>
          <span className="kc-jr-sub">{t`累计净盈亏（${unit}），按平仓日`}</span>
          <span className="kc-jr-spacer" />
          <Segmented
            size="sm"
            label={t`曲线显示`}
            value={mode}
            options={CURVE_MODES.map(([id, label]) => [id, i18n._(label)] as const)}
            onValue={(value) => setMode(value === 'daily' ? 'daily' : 'cumulative')}
          />
        </header>
        <PerformanceChart
          bars={bars}
          mode={mode}
          currency={unit}
          label={mode === 'daily' ? t`绩效曲线（每日净盈亏）` : t`绩效曲线（累计净盈亏）`}
        />
      </section>
      <TradingCalendar stats={stats} now={now} />
      <div className="kc-jr-two">
        <section className="kc-jr-panel" aria-label={t`按品种盈亏`}>
          <header>
            <h4>{t`按品种盈亏`}</h4>
            <span className="kc-jr-sub">{unit}</span>
          </header>
          <CategoryChart items={symbols} format={money} signed label={t`按品种盈亏`} empty={t`没有成交`} />
        </section>
        <section className="kc-jr-panel" aria-label={t`按品种成交额`}>
          <header>
            <h4>{t`按品种成交额`}</h4>
            <span className="kc-jr-sub">{t`开仓与平仓两边，占比`}</span>
          </header>
          {currencies.size > 1 ? (
            <p className="kc-jr-empty-note">
              {t`这一组里的品种计价币不同（${[...currencies].join('、')}），占比没有意义，不画。`}
            </p>
          ) : (
            <CategoryChart
              items={allocation}
              format={percent}
              signed={false}
              label={t`按品种成交额占比`}
              empty={t`没有成交`}
            />
          )}
        </section>
      </div>
      <div className="kc-jr-two">
        <section className="kc-jr-panel" aria-label={t`按小时`}>
          <header>
            <h4>{t`按小时`}</h4>
            <span className="kc-jr-sub">{t`平仓的本地小时，净盈亏`}</span>
          </header>
          <CategoryChart items={hours} format={money} signed label={t`按小时的净盈亏`} empty={t`没有成交`} />
        </section>
        <section className="kc-jr-panel" aria-label={t`按星期`}>
          <header>
            <h4>{t`按星期`}</h4>
            <span className="kc-jr-sub">{t`平仓的本地星期，净盈亏`}</span>
          </header>
          <CategoryChart items={weekdays} format={money} signed label={t`按星期的净盈亏`} empty={t`没有成交`} />
        </section>
      </div>
      <MistakeStatsTable trips={trips} tags={tags} currency={unit} />
      <AdvancedStats stats={stats} annualDays={annualDays} />
    </div>
  )
}
