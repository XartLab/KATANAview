// SPDX-License-Identifier: AGPL-3.0-only
import type { BadgeTone } from '../table-rows'
import { type Problem } from '../../i18n/problem'
import { ReasonText } from '../../ui/ReasonText'

export type Segment = { label: string; value: number; tone: BadgeTone }

/**
 * 分段条（#443）：照 TradingView「市场广度」的上涨 / 下跌条，一条横条按家数比例分段，下面每段写「名字 家数 · 占比」。
 * 一段都没有（总数是 0 或取不到）时只写原因或「—」，不画空条。
 */
export function SegmentBarView({
  label,
  segments,
  reason,
}: {
  label?: string
  segments: readonly Segment[]
  reason?: string | Problem | null
}) {
  const total = segments.reduce((sum, segment) => sum + Math.max(0, segment.value), 0)
  return (
    <figure className="kc-an-segbar">
      {label && <figcaption className="kc-an-chart-label">{label}</figcaption>}
      {total > 0 ? (
        <>
          <div className="kc-an-segbar-track" aria-hidden="true">
            {segments.map((segment) =>
              segment.value > 0 ? (
                <span
                  key={segment.label}
                  className={`is-${segment.tone}`}
                  style={{ flexGrow: segment.value, flexBasis: 0 }}
                />
              ) : null,
            )}
          </div>
          <ul className="kc-an-segbar-legend">
            {segments.map((segment) => (
              <li key={segment.label} className={`is-${segment.tone}`}>
                <span className="kc-an-segbar-name">{segment.label}</span>
                <span className="kc-an-segbar-value">
                  {segment.value} · {((Math.max(0, segment.value) / total) * 100).toFixed(1)}%
                </span>
              </li>
            ))}
          </ul>
        </>
      ) : (
        <p className="kc-an-table-reason">{reason ? <ReasonText reason={reason} /> : '—'}</p>
      )}
    </figure>
  )
}
