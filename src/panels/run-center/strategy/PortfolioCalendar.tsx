// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { DistributionBars } from '@katana-ui/react/quant'
import type { relativeSeries } from './merge-replay'
import { Sparkline } from '@katana-ui/react'
import { Button } from '../../../ui/Button'
import { useDisplayZone } from '../../../time/use-display-zone'
import { calendarReturns } from './calendar-returns'

export function PortfolioCalendar({
  times,
  stats,
  index,
  pick,
  pct,
}: {
  times: number[]
  stats: NonNullable<ReturnType<typeof relativeSeries>>
  index: (number | null)[]
  pick: (range: { from: number; to: number }) => void
  pct: (v: number | null) => string
}) {
  const { t } = useLingui()
  const zone = useDisplayZone()
  const { months, weekdays } = calendarReturns(times, stats.returnsBp, index, zone)
  const labels = [t`周一`, t`周二`, t`周三`, t`周四`, t`周五`, t`周六`, t`周日`]
  const drill = ({ label, from, to }: (typeof months)[number]) => (
    <Button key={label} size="sm" onClick={() => pick({ from, to })}>
      {label}
    </Button>
  )
  return (
    <>
      <div className="kc-cost-chips">
        <strong>{t`滚动信息比率`} · 20</strong>
        {stats.ratios.length > 1 ? (
          <Sparkline className="kc-an-spark" label={t`滚动信息比率`} values={stats.ratios} />
        ) : null}
        {stats.ratios.at(-1)?.toFixed(2) ?? '—'}
        <details>
          <summary>{t`区间收益分布`} · bp</summary>
          <DistributionBars label={t`区间收益分布`} bins={stats.bins} empty="—" />
        </details>
      </div>
      <details>
        <summary>{t`月度收益与星期分布`}</summary>
        <div className="kc-exec-scroll">
          <table aria-label={t`月度收益`}>
            <thead>
              <tr>
                {[t`月份`, t`组合收益`, t`基准收益`, t`超额收益`].map((h) => (
                  <th key={h}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {months.map((m) => (
                <tr key={m.label}>
                  <td>{drill(m)}</td>
                  <td>{pct(m.gain)}</td>
                  <td>{pct(m.benchmark)}</td>
                  <td>{pct(m.benchmark === null ? null : m.gain - m.benchmark)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <table aria-label={t`星期分布`}>
            <thead>
              <tr>
                {[t`星期`, t`样本日`, t`平均日收益`, t`上涨占比`, t`最差单日`, t`最佳单日`].map((h) => (
                  <th key={h}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {weekdays.map((periods, i) => {
                if (!periods.length) return null
                const values = periods.map((d) => d.gain)
                return (
                  <tr key={i}>
                    <td>{labels[i]}</td>
                    <td>
                      <details>
                        <summary>{values.length}</summary>
                        {periods.map(drill)}
                      </details>
                    </td>
                    <td>
                      {pct(values.reduce((s, n) => s + n, 0) / values.length)}
                      {values.length > 1 && <Sparkline className="kc-an-spark" label={labels[i]} values={values} />}
                    </td>
                    <td>{pct(values.filter((v) => v > 0).length / values.length)}</td>
                    <td>{pct(Math.min(...values))}</td>
                    <td>{pct(Math.max(...values))}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </details>
    </>
  )
}
