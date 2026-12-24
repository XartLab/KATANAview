// SPDX-License-Identifier: AGPL-3.0-only
import '../../styles/lot-reminders.css'

// 「离目标还差多少」的双向刻度（#3067 持仓提醒）：左端止损、右端止盈，中间一道竖线是成本，圆点是现价，
// 成本到现价之间涂上涨跌色（读全局的 --pnl-up / --pnl-down：Console 红涨绿跌，Graphite 按它的设置）。
// 通用的视觉件，应搬到 KatanaUI（本轮来不及发版，先放应用里）；位置由 lot-reminders.ts 的 rangeOf 算成 0–1。

export function TargetRange({
  cost,
  last,
  over,
  label,
}: {
  cost: number
  last: number | null
  over: 'low' | 'high' | null
  label: string
}) {
  const percent = (value: number) => `${(value * 100).toFixed(2)}%`
  const rising = last !== null && last >= cost
  return (
    <span className={`kc-lot-range${over ? ` is-over-${over}` : ''}`} role="img" aria-label={label} title={label}>
      <span className="kc-lot-range-track" aria-hidden="true" />
      {last !== null && (
        <span
          className={`kc-lot-range-fill ${rising ? 'is-up' : 'is-down'}`}
          aria-hidden="true"
          style={{ left: percent(Math.min(cost, last)), width: percent(Math.abs(last - cost)) }}
        />
      )}
      <span className="kc-lot-range-cost" aria-hidden="true" style={{ left: percent(cost) }} />
      {last !== null && (
        <span
          className={`kc-lot-range-dot ${rising ? 'is-up' : 'is-down'}`}
          aria-hidden="true"
          style={{ left: percent(last) }}
        />
      )}
    </span>
  )
}
