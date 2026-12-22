// SPDX-License-Identifier: AGPL-3.0-only
import { Tag } from '@katana-ui/react'
import { useLingui } from '@lingui/react/macro'
import type { RateLimiter } from '../../connections/sources/data-status'
import { queueCell } from './rate-limit-model'
import { useRateText } from './use-rate-text'

// 「限速排队」一格（#3002）：空闲写「—」，排着队写「3 条 · 约 12 秒」，冷却写「冷却 · 还 40 秒」（琥珀描边的标签，悬停看原因）。
// 冷却用琥珀（warn），不用红绿：A 股红涨绿跌，红绿留给涨跌。数字用等宽数字，格子留够宽度，每秒刷新不跳宽（data-status.css）。
// 没对上限频器、读不到快照也写「—」，悬停写原因，不编数。

export function RateQueueCell({ limiter, unavailable }: { limiter: RateLimiter | null; unavailable: string | null }) {
  const { t } = useLingui()
  const { causeText, cellText } = useRateText()
  if (unavailable !== null)
    return (
      <span className="kc-data-queue" data-queue="unavailable" title={unavailable}>
        —
      </span>
    )
  if (!limiter)
    return (
      <span className="kc-data-queue" data-queue="none" title={t`这个数据集的来源没有登记限频器，取数不排队`}>
        —
      </span>
    )
  const cell = queueCell(limiter)
  const upstream = limiter.upstream
  if (cell.kind === 'cooling') {
    const cause = causeText(cell.cause)
    const failures = limiter.cooling?.failures ?? 0
    return (
      <span className="kc-data-queue" data-queue="cooling" data-cause={cell.cause}>
        <Tag
          tone="warn"
          outlined
          title={t`${upstream} 在冷却：${cause}（${cell.reason}），连续 ${failures} 次失败；冷却期间这个上游的请求直接失败`}
        >
          {cellText(cell)}
        </Tag>
      </span>
    )
  }
  if (cell.kind === 'queued') {
    const waited = Math.ceil((limiter.oldestWaitMs ?? 0) / 1000)
    return (
      <span
        className="kc-data-queue"
        data-queue="queued"
        title={t`${upstream}：排队 ${cell.count} 条，最早一条已等 ${waited} 秒；预计还要约 ${cell.seconds} 秒（只算限频，不含上游回应的时间）`}
      >
        {cellText(cell)}
      </span>
    )
  }
  const rpm = limiter.rpm
  return (
    <span
      className="kc-data-queue"
      data-queue="idle"
      title={rpm === null ? t`${upstream}：空闲，不限频` : t`${upstream}：空闲（每分钟最多 ${rpm} 次）`}
    >
      {cellText(cell)}
    </span>
  )
}
