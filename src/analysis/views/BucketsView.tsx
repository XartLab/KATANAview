// SPDX-License-Identifier: AGPL-3.0-only
import type { BadgeTone } from '../table-rows'
import { type Problem } from '../../i18n/problem'
import { ReasonText } from '../../ui/ReasonText'

export type Bucket = { label: string; count: number; tone: BadgeTone }

/** 最高那根柱多高（px）：柱顶的家数与柱下的档名在柱区外面，各档的档名对成一行。 */
const BAR_MAX = 64

/**
 * 分好档的分布柱（#443）：照长桥「涨跌分布」，几档柱从左到右，柱顶标家数，柱下写档名；下面一行按颜色汇总
 * （如「下跌 4846 · 平 49 · 上涨 412」），右上角写数据时间。档与家数由数据源算好，这里只画。
 */
export function BucketsView({
  label,
  buckets,
  summary,
  asOf,
  reason,
}: {
  label?: string
  buckets: readonly Bucket[]
  /** 汇总那一行：按颜色加起来，每项一个名字；给空数组就不画这一行（报头已有这几个数的看板，#2229）。 */
  summary: readonly { label: string; tone: BadgeTone }[]
  asOf?: string
  reason?: string | Problem | null
}) {
  const most = Math.max(1, ...buckets.map((bucket) => bucket.count))
  const total = buckets.reduce((sum, bucket) => sum + bucket.count, 0)
  return (
    <figure className="kc-an-buckets">
      {(label || asOf) && (
        <figcaption className="kc-an-buckets-head">
          {label && <span className="kc-an-chart-label">{label}</span>}
          {asOf && <span className="kc-an-buckets-time">{asOf}</span>}
        </figcaption>
      )}
      {total > 0 ? (
        <>
          <div className="kc-an-buckets-bars">
            {buckets.map((bucket) => (
              <div key={bucket.label} className={`kc-an-bucket is-${bucket.tone}`}>
                <span className="kc-an-bucket-count">{bucket.count}</span>
                <span className="kc-an-bucket-bar" style={{ height: `${(bucket.count / most) * BAR_MAX}px` }} />
                <span className="kc-an-bucket-label">{bucket.label}</span>
              </div>
            ))}
          </div>
          {summary.length > 0 && (
            <p className="kc-an-buckets-summary">
              {summary.map((item, i) => (
                <span key={item.label} className={`is-${item.tone}`}>
                  {i > 0 && ' · '}
                  {item.label}{' '}
                  {buckets.filter((bucket) => bucket.tone === item.tone).reduce((sum, b) => sum + b.count, 0)}
                </span>
              ))}
            </p>
          )}
        </>
      ) : (
        <p className="kc-an-table-reason">{reason ? <ReasonText reason={reason} /> : '—'}</p>
      )}
    </figure>
  )
}
