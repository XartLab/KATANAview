// SPDX-License-Identifier: AGPL-3.0-only
import { useMemo, useState } from 'react'
import type { JournalStats } from '@katanaview/ledger'
import { Segmented } from '../../ui/Segmented'
import { AdvancedStats } from './AdvancedStats'
import { ColumnBars } from './ColumnBars'
import { formatAmount, formatPnl, performanceBars, type CurveMode } from './journal-view'
import { PerformanceChart } from './PerformanceChart'
import { RowBars } from './RowBars'
import { StatCards } from './StatCards'
import { TradingCalendar } from './TradingCalendar'

// 统计页（照 ATAS X Trading Journal 的 Statistics，#232 实测）：卡片、绩效曲线、交易日历、按品种盈亏、按品种成交额占比、
// 按小时、按星期、高级统计。数据来自已经过滤好的行（ledger/journal-stats.ts 算），这里只摆。

const WEEKDAY_NAMES = ['周一', '周二', '周三', '周四', '周五', '周六', '周日']
const CURVE_MODES = [
  ['cumulative', '累计'],
  ['daily', '每日'],
] as const

export function StatsPage({ stats, now, annualDays }: { stats: JournalStats; now: number; annualDays: number }) {
  const [mode, setMode] = useState<CurveMode>('cumulative')
  const bars = useMemo(() => performanceBars(stats.dailyCurve, mode), [stats.dailyCurve, mode])
  const unit = stats.currency
  const hours = stats.byHour.map((h) => ({
    id: String(h.hour),
    label: String(h.hour),
    value: h.net.toNumber(),
    text: `${formatPnl(h.net, 2)} ${unit}（${h.trades} 笔）`,
    trades: h.trades,
  }))
  const weekdays = stats.byWeekday.map((d) => ({
    id: String(d.weekday),
    label: WEEKDAY_NAMES[d.weekday],
    value: d.net.toNumber(),
    text: `${formatPnl(d.net, 2)} ${unit}（${d.trades} 笔）`,
    trades: d.trades,
  }))
  const symbols = stats.bySymbol.map((s) => ({
    id: s.instrument,
    label: s.instrument.includes('@') ? s.instrument.slice(0, s.instrument.lastIndexOf('@')) : s.instrument,
    value: s.net.toNumber(),
    text: formatPnl(s.net, 2),
    title: `${s.instrument}：${formatPnl(s.net)} ${unit}，${s.trades} 笔`,
  }))
  // 占比：成交额是各品种自己的计价币；这一组里计价币不一样时占比没有意义，不画
  const currencies = new Set(stats.bySymbol.map((s) => s.notionalCurrency))
  const totalNotional = stats.bySymbol.reduce((sum, s) => sum + s.notional.toNumber(), 0)
  const allocation = stats.bySymbol
    .map((s) => ({
      id: s.instrument,
      label: s.instrument.includes('@') ? s.instrument.slice(0, s.instrument.lastIndexOf('@')) : s.instrument,
      value: s.notional.toNumber(),
      text: `${totalNotional ? ((s.notional.toNumber() / totalNotional) * 100).toFixed(1) : '0.0'}%`,
      title: `${s.instrument}：成交额 ${formatAmount(s.notional, 2)} ${s.notionalCurrency}`,
    }))
    .sort((a, b) => b.value - a.value)

  return (
    <div className="kc-jr-stats">
      <StatCards stats={stats} />
      <section className="kc-jr-panel" aria-label="绩效曲线">
        <header>
          <h4>绩效曲线</h4>
          <span className="kc-jr-sub">累计净盈亏（{unit}），按平仓日</span>
          <span className="kc-jr-spacer" />
          <Segmented
            size="sm"
            label="曲线显示"
            value={mode}
            options={CURVE_MODES}
            onValue={(value) => setMode(value === 'daily' ? 'daily' : 'cumulative')}
          />
        </header>
        <PerformanceChart
          bars={bars}
          mode={mode}
          currency={unit}
          label={`绩效曲线（${mode === 'daily' ? '每日' : '累计'}净盈亏）`}
        />
      </section>
      <TradingCalendar stats={stats} now={now} />
      <div className="kc-jr-two">
        <section className="kc-jr-panel" aria-label="按品种盈亏">
          <header>
            <h4>按品种盈亏</h4>
            <span className="kc-jr-sub">{unit}</span>
          </header>
          <RowBars items={symbols} signed label="按品种盈亏" empty="没有成交" />
        </section>
        <section className="kc-jr-panel" aria-label="按品种成交额">
          <header>
            <h4>按品种成交额</h4>
            <span className="kc-jr-sub">开仓与平仓两边，占比</span>
          </header>
          {currencies.size > 1 ? (
            <p className="kc-jr-empty-note">
              这一组里的品种计价币不同（{[...currencies].join('、')}），占比没有意义，不画。
            </p>
          ) : (
            <RowBars items={allocation} signed={false} label="按品种成交额占比" empty="没有成交" />
          )}
        </section>
      </div>
      <div className="kc-jr-two">
        <section className="kc-jr-panel" aria-label="按小时">
          <header>
            <h4>按小时</h4>
            <span className="kc-jr-sub">平仓的本地小时，净盈亏</span>
          </header>
          <ColumnBars items={hours} label="按小时的净盈亏" labelEvery={3} />
        </section>
        <section className="kc-jr-panel" aria-label="按星期">
          <header>
            <h4>按星期</h4>
            <span className="kc-jr-sub">平仓的本地星期，净盈亏</span>
          </header>
          <ColumnBars items={weekdays} label="按星期的净盈亏" />
        </section>
      </div>
      <AdvancedStats stats={stats} annualDays={annualDays} />
    </div>
  )
}
