// SPDX-License-Identifier: AGPL-3.0-only
import { Tag } from '@katana-ui/react'
import { Meter } from '@katana-ui/react/blocks'
import { useLingui } from '@lingui/react/macro'
import type { RateLimiter } from '../../connections/sources/data-status'
import type { Row } from './data-status-model'
import { queueCell, secondsOf, sharedWith, tokenLevel } from './rate-limit-model'
import { useRateText } from './use-rate-text'

// 数据集详情里的「限速」一段（#3002）：经哪个上游、每分钟几次、额度余量条（最近 60 秒还能发几个）、排队与预计等待、
// 最近一分钟发出 / 被限、冷却与原因、与几个数据集共用这个上游的额度（A 股公开源按上游共享限频，一个上游冷却会拖慢几个数据集）。
// 余量条用中性色、用完转琥珀，不用红绿（A 股红涨绿跌）。

/** 共用的数据集最多列几个名字，多了写「等 N 个」：一行写得下的量，版面取舍，没有实测依据。 */
const SHARED_NAMES_MAX = 6

export function RateLimitSection({
  row,
  limiter,
  unavailable,
}: {
  row: Row
  limiter: RateLimiter | null
  unavailable: string | null
}) {
  const { t } = useLingui()
  const { causeText, cellText } = useRateText()
  const title = <h4 className="kc-data-title">{t`限速`}</h4>
  if (unavailable !== null || !limiter)
    return (
      <section aria-label={t`限速`} className="kc-data-rate">
        {title}
        <p className="kc-data-muted">{unavailable ?? t`这个数据集的来源没有登记限频器，取数不排队。`}</p>
      </section>
    )
  const cell = queueCell(limiter)
  const level = tokenLevel(limiter)
  const shared = sharedWith(row, limiter)
  // 数据集 id 是 ASCII（cn.snapshot、ohlcv-1d），两种语言都用逗号隔开。
  const named = shared.slice(0, SHARED_NAMES_MAX).join(', ')
  const more = shared.length - SHARED_NAMES_MAX
  const sharedCount = shared.length
  const { sent, limited, rejected } = limiter.minute
  const waited = limiter.oldestWaitMs === null ? null : secondsOf(limiter.oldestWaitMs)
  const rpm = limiter.rpm
  const { remaining } = limiter.minute
  return (
    <section aria-label={t`限速`} className="kc-data-rate" data-rate-limiter={limiter.id}>
      <h4 className="kc-data-title">
        {t`限速`}
        <span className="kc-data-muted">{limiter.upstream}</span>
      </h4>
      <dl className="kc-data-rate-grid">
        <dt>{t`频率`}</dt>
        <dd className="kc-data-num">{rpm === null ? t`不限频` : t`每分钟最多 ${rpm} 次，逐个发出`}</dd>
        {level && (
          <>
            <dt>{t`令牌`}</dt>
            <dd className="kc-data-rate-meter">
              <Meter
                label={t`现在能放行`}
                value={level.tokens}
                max={level.max}
                valueText={`${level.tokens} / ${level.max}`}
                tone={level.tokens < 1 ? 'warn' : 'neutral'}
              />
            </dd>
          </>
        )}
        <dt>{t`排队`}</dt>
        <dd className="kc-data-num">
          {waited === null ? t`没有排队` : t`${limiter.queued} 条，最早一条已等 ${waited} 秒`}
          {cell.kind === 'queued' && t` · 预计还要约 ${cell.seconds} 秒`}
        </dd>
        <dt>{t`最近一分钟`}</dt>
        <dd className="kc-data-num">
          {t`发出 ${sent} 次 · 被限 ${limited} 次`}
          {rejected > 0 && t` · 冷却中拒掉 ${rejected} 次`}
          {limited > 0 && <span className="kc-data-muted">{t`（被限：发出前等过限频）`}</span>}
          {remaining !== null && rpm !== null && t` · 最近 60 秒还能发 ${remaining} / ${rpm} 次`}
        </dd>
        <dt>{t`冷却`}</dt>
        <dd>
          {cell.kind === 'cooling' ? (
            <CoolingLine cell={cell} cause={causeText(cell.cause)} text={cellText(cell)} />
          ) : (
            <span className="kc-data-muted">{t`没在冷却`}</span>
          )}
        </dd>
        {shared.length > 0 && (
          <>
            <dt>{t`共用`}</dt>
            <dd title={shared.join(', ')}>
              {t`与 ${sharedCount} 个数据集共用这个上游的额度`}
              <span className="kc-data-muted">{more > 0 ? t`（${named} 等）` : t`（${named}）`}</span>
            </dd>
          </>
        )}
      </dl>
      <p className="kc-data-muted">{t`预计等待只算限频，不含上游回应的时间。`}</p>
    </section>
  )
}

/** 冷却那一行：琥珀标签写还几秒，后面写原因的说法与上游原文。 */
function CoolingLine({
  cell,
  cause,
  text,
}: {
  cell: { reason: string; failures: number }
  cause: string
  text: string
}) {
  const { t } = useLingui()
  const { reason, failures } = cell
  return (
    <span className="kc-data-rate-cool">
      <Tag tone="warn" outlined>
        {text}
      </Tag>
      <span>{t`${cause}，连续 ${failures} 次失败`}</span>
      <span className="kc-data-muted">{reason}</span>
    </span>
  )
}
