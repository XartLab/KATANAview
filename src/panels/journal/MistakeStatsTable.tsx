// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useMemo } from 'react'
import type { Tag } from '@katanaview/ledger'
import { formatPercent, formatPnlMoney, pnlClass } from '../ledger-tables/journal-view'
import { mistakeStats } from './mistake-stats'
import type { TripRow } from './trips-view'

// 统计页「按错误类型」（#577，#390）：哪种错误最花钱。表的样子同剧本页的分组表（kc-jr-pb-table）。
// 行是「交易」页同一条过滤行过滤后的笔，只算已平的；口径与重复计数的说明在 mistake-stats.ts。

export function MistakeStatsTable({
  trips,
  tags,
  currency,
}: {
  trips: readonly TripRow[]
  tags: readonly Tag[]
  currency: string
}) {
  const { t, i18n } = useLingui()
  const none = t`没有错误类型`
  const stats = useMemo(
    () => mistakeStats(trips, tags, currency, none),
    // 语言一换「没有错误类型」那一行的名字要跟着换
    // oxlint-disable-next-line react/exhaustive-deps
    [trips, tags, currency, none, i18n.locale],
  )
  return (
    <section className="kc-jr-panel" aria-label={t`按错误类型`}>
      <header>
        <h4>{t`按错误类型`}</h4>
        <span className="kc-jr-sub">{t`已平的交易，一笔带多个类型时各计一次，合计会重复`}</span>
      </header>
      {stats.length === 0 ? (
        <p className="kc-jr-empty-note">{t`没有已平的交易`}</p>
      ) : (
        <div className="kc-jr-pb-table" role="table" aria-label={t`按错误类型`}>
          <div className="kc-jr-pb-row is-mistake is-head" role="row">
            <span role="columnheader">{t`错误类型`}</span>
            <span role="columnheader" className="is-end">
              {t`笔数`}
            </span>
            <span role="columnheader" className="is-end">
              {t`胜率`}
            </span>
            <span role="columnheader" className="is-end">
              {t`净盈亏（${currency}）`}
            </span>
            <span role="columnheader" className="is-end">
              {t`平均每笔`}
            </span>
          </div>
          {stats.map((row) => (
            <div
              key={row.id ?? 'none'}
              className={`kc-jr-pb-row is-mistake${row.id === null ? ' is-unfiled' : ''}`}
              role="row"
            >
              <span role="cell" className="kc-jr-pb-name">
                <span>
                  <strong>{row.name}</strong>
                </span>
              </span>
              <span role="cell" className="is-end kc-jr-num">
                {row.trades}
              </span>
              <span role="cell" className="is-end kc-jr-num">
                {formatPercent(row.winRate)}
              </span>
              <span role="cell" className={`is-end kc-jr-num ${pnlClass(row.trades ? row.net : null)}`}>
                {row.trades ? formatPnlMoney(row.net, currency) : '—'}
              </span>
              <span role="cell" className={`is-end kc-jr-num ${pnlClass(row.average)}`}>
                {row.average ? formatPnlMoney(row.average, currency) : '—'}
              </span>
            </div>
          ))}
        </div>
      )}
    </section>
  )
}
