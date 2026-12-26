// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { now as clockNow } from '../../../connections/clock'
import { datasetName } from '../../../connections/sources/dataset-names'
import { ageLabel } from '../../../connections/sources/feed-health'
import {
  freshnessByDataset,
  freshnessLabel,
  freshnessNow,
  type FreshSource,
} from '../../../connections/sources/freshness'
import { renderProblem } from '../../../i18n/problem'
import { formatDateTime } from '../../../time/format'
import { useDisplayZone } from '../../../time/use-display-zone'
import { FreshnessBadge, useNow, type FreshnessDetail } from '@katana-ui/react'

// 格头、面板工具条上的新鲜度徽标（#2720）：拿几路数据的读数（取数登记表的查询，analysis/fetching.ts），每秒按 connections/freshness.ts 算一次，
// 画最不新鲜的那一路。每秒只重画这个小件，不牵动整格（读数在这里走，不在格子的状态里）。点徽标走调用方给的重取（看板格子与分析面板的「重试」同一条路：整块重建、重新取）。

/** 一秒走一格：读数写到秒（「3 秒前」），跟日志面板的行情源摘要（use-feed-health.ts 的 FEED_TICK_MS）同一个节奏。 */
const TICK_MS = 1000

export function FreshnessIndicator({ sources, onReload }: { sources: readonly FreshSource[]; onReload?: () => void }) {
  const { t, i18n } = useLingui()
  const zone = useDisplayZone()
  const now = useNow(TICK_MS, clockNow)
  // 本来就没有的那几路没有新鲜度可言；全是这种时不出徽标，原因在格头的 ⓘ 里。
  const known = sources.filter((source) => !source.absent)
  const worst = freshnessNow(known, now)
  if (!worst) return null
  const { state, source } = worst
  const period = source.periodMs === null ? t`只取一次（不定时刷新）` : t`每 ${Math.round(source.periodMs / 1000)} 秒`
  const details: FreshnessDetail[] = [
    { label: t`数据`, value: source.dataset ? datasetName(i18n, source.dataset, source.name) : source.name },
    { label: t`来源`, value: source.source ?? t`未知` },
    { label: t`刷新周期`, value: period },
    {
      label: t`最近成功`,
      value: source.lastSuccessAt === null ? t`还没取到` : formatDateTime(source.lastSuccessAt, zone),
    },
    {
      label: t`最近错误`,
      value:
        source.lastErrorAt === null || source.lastError === null
          ? t`无`
          : `${formatDateTime(source.lastErrorAt, zone)} · ${renderProblem(source.lastError, i18n)}`,
    },
  ]
  const datasets = freshnessByDataset(known, now).length
  if (datasets > 1) details.push({ label: t`数据集`, value: t`这一格共 ${datasets} 个，徽标写最不新鲜的一个` })
  const status = freshnessLabel(state)
  const reading = state === 'closed' || source.lastSuccessAt === null ? undefined : ageLabel(now - source.lastSuccessAt)
  const said = reading ? t`${status}：${reading}` : status
  return (
    <FreshnessBadge
      state={state}
      status={status}
      label={onReload ? t`${said}，点一下重新取数` : said}
      reloadHint={t`点一下重新取数`}
      // 收盘数据写「收盘数据」不写几秒前（#2720 实现决定）；什么时候取到的在悬停卡里。
      reading={reading}
      details={details}
      onReload={onReload}
    />
  )
}
