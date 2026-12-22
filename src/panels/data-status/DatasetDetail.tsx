// SPDX-License-Identifier: AGPL-3.0-only
import { DistributionBars } from '@katana-ui/react/quant'
import { useLingui } from '@lingui/react/macro'
import type { CSSProperties, ReactNode } from 'react'
import type { DatasetStatus, GapStatus } from '../../connections/sources/data-status'
import { formatDate, formatDateTime } from '../../time/format'
import { useDisplayZone } from '../../time/use-display-zone'
import { Button } from '../../ui/Button'
import { gapBins, refetchSpan } from './data-status-model'
import { useOutcomeText } from './use-outcome-text'

// 点开一行的详情（#2377）：缺口列表（每个缺口带上次取数的结果与「重新取」）、缺口按月的分布、各分区最近一次取数记录。
// 日期写 UTC 日（仓库按 ts_event 的 UTC 日分区、算缺口），表头已写明；取数时刻按显示时区。

/** 一个缺口 [from, to) 写成「起 到 止（含）」，同一天只写一个日期。 */
export function gapRange(gap: Pick<GapStatus, 'from' | 'to'>): string {
  const first = formatDate(gap.from, 'utc')
  const last = formatDate(gap.to - 1, 'utc')
  return first === last ? first : `${first} ~ ${last}`
}

export function DatasetDetail({
  dataset,
  busy,
  canRefetch,
  notice,
  onRefetch,
  limit,
}: {
  dataset: DatasetStatus
  busy: boolean
  /** 仓库能写、有来源：不能时按钮灰着并在旁边写原因。 */
  canRefetch: boolean
  notice: string | null
  onRefetch: (span: { from: number; to: number }) => void
  /** 「限速」一段（#3002，RateLimitSection），放在缺口与取数记录之间：排队与冷却解释「为什么慢」。 */
  limit?: ReactNode
}) {
  const { t } = useLingui()
  const outcomeText = useOutcomeText()
  // 取数时刻按显示时区写：只为显示时区变了时重画，值不用（决策记录 0023）。
  useDisplayZone()
  const span = refetchSpan(dataset.gaps)
  const bins = gapBins(dataset.gaps)
  const hidden = dataset.outcomesTotal - dataset.outcomes.length
  return (
    <div className="kc-data-detail" data-dataset-detail={dataset.id}>
      <section aria-label={t`缺口`}>
        <h4 className="kc-data-title">
          {t`缺口`}
          {span && dataset.gaps.length > 1 && (
            <Button size="sm" disabled={busy || !canRefetch} onClick={() => onRefetch(span)}>
              {busy ? t`正在取…` : t`重新取全部缺口`}
            </Button>
          )}
        </h4>
        {notice && (
          <p className="kc-data-notice" role="status">
            {notice}
          </p>
        )}
        {dataset.gaps.length === 0 ? (
          <p className="kc-data-muted">{t`没有缺口`}</p>
        ) : (
          <>
            <ul className="kc-data-gaps">
              {dataset.gaps.map((gap) => (
                <li key={gap.from} data-gap={gap.from}>
                  <span className="kc-data-gap-range">{gapRange(gap)}</span>
                  <span>{t`缺 ${gap.days} 个交易日`}</span>
                  <span className="kc-data-muted">
                    {gap.position === 'tail' ? t`在已存的最后一段之后` : t`夹在已存的两段中间`}
                  </span>
                  <span className="kc-data-gap-fetch">
                    {gap.lastFetch.kind === 'hit'
                      ? t`上次取数 ${formatDateTime(gap.lastFetch.outcome.at)}：${outcomeText(gap.lastFetch.outcome)}`
                      : gap.lastFetch.kind === 'other-segment'
                        ? t`没有这一段的取数记录（所在分区最近一次取的是别的段：${outcomeText(gap.lastFetch.outcome)}）`
                        : t`没有取数记录（没试过，或记录丢了）`}
                  </span>
                  <Button
                    size="sm"
                    disabled={busy || !canRefetch}
                    aria-label={t`重新取 ${gapRange(gap)}`}
                    onClick={() => onRefetch({ from: gap.from, to: gap.to })}
                  >
                    {busy ? t`正在取…` : t`重新取`}
                  </Button>
                </li>
              ))}
            </ul>
            <div className="kc-data-dist" style={{ '--bins': bins.length } as CSSProperties}>
              <DistributionBars
                bins={bins}
                label={t`缺的交易日按月分布`}
                height={72}
                formatCount={(count) => String(count)}
              />
            </div>
          </>
        )}
      </section>
      {limit}
      <section aria-label={t`最近取数记录`}>
        <h4 className="kc-data-title">{t`最近取数记录`}</h4>
        {dataset.outcomes.length === 0 ? (
          <p className="kc-data-muted">{t`没有取数记录`}</p>
        ) : (
          <ul className="kc-data-outcomes">
            {dataset.outcomes.map((outcome) => (
              <li key={`${outcome.at}|${outcome.from}`} data-result={outcome.result}>
                <span>{formatDateTime(outcome.at)}</span>
                <span className="kc-data-muted">{outcome.source}</span>
                <span>{`${formatDate(outcome.from, 'utc')} ~ ${formatDate(outcome.to - 1, 'utc')}`}</span>
                <span>{outcomeText(outcome)}</span>
              </li>
            ))}
          </ul>
        )}
        <p className="kc-data-muted">
          {hidden > 0 ? t`另有 ${hidden} 条没有列出。` : ''}
          {t`仓库每个分区只留最近一次取数，所以这里是各分区最近一次的记录。`}
        </p>
      </section>
    </div>
  )
}
