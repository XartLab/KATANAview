// SPDX-License-Identifier: AGPL-3.0-only
import { Button } from '@katana-ui/react'
import { plural } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { openSourceIds } from '../../connections/connect/connection'
import { ageLabel, feedStateLabel, type FeedRow } from '../../connections/sources/feed-health'
import { freshnessLabel } from '../../connections/sources/freshness'
import { useFeedHealth } from '../../connections/sources/use-feed-health'
import { feedSourceId } from '../../logging/log'
import { Led } from '../../ui/Led'
import { usePanelHost } from '../kit/host'
import type { PanelContext } from '../kit/types'

// 日志面板顶上的「行情源」摘要（#1666）：每个已开启的数据源一格：名字、状态（已连 / 连接中 / 重连中 / 断开）、订阅数、最近一条数据距今多久；
// 订阅在、却超过 FEED_STALE_MS 没收到数据的标「没在更新」。点一格，下面的日志就只看这个源（来源筛选）；再点回到全部来源。
// 「本机服务」不在这里：它自己的状态在顶栏，日志里是「本机服务」那一支。订阅数与最近数据只数前端自己开的订阅（主线程与两个 Worker），
// 本机服务那头的数据源怎么样、它收到了什么，服务没有报给前端，这里不猜。

function Feed({ row, now, ctx }: { row: FeedRow; now: number; ctx: PanelContext }) {
  const { t } = useLingui()
  const source = feedSourceId(row.rawId)
  const on = ctx.settings.source === source
  const subscriptions = plural(row.subscriptions, { other: '# 个订阅' })
  const lastData =
    row.subscriptions === 0
      ? t`无订阅`
      : row.lastDataAt === null
        ? t`还没收到数据`
        : t`最近数据 ${ageLabel(now - row.lastDataAt)}`
  return (
    <li>
      <Button
        variant="ghost"
        size="sm"
        className={`kc-logs-feed${on ? ' is-on' : ''}`}
        data-state={row.state}
        data-stale={row.stale ? 'true' : undefined}
        data-freshness={row.freshness ?? undefined}
        aria-pressed={on}
        title={on ? t`显示全部来源的日志` : t`只看${row.name}的日志：${row.detail}`}
        onClick={() => ctx.dispatch({ type: 'set', key: 'source', value: on ? 'all' : source })}
      >
        <Led state={row.tone} label={feedStateLabel(row.state)} />
        <b className="kc-logs-feed-name">{row.name}</b>
        <span className="kc-logs-feed-state" data-tone={row.tone}>
          {feedStateLabel(row.state)}
        </span>
        <span className="kc-logs-feed-meta">{subscriptions}</span>
        <span className="kc-logs-feed-meta">{lastData}</span>
        {/* 延迟、停更跟徽标读同一份新鲜度（connections/freshness.ts，#2720）：停更就是原来的「没在更新」。 */}
        {row.freshness === 'stalled' ? (
          <span className="kc-logs-feed-stale" role="status">
            {t`没在更新`}
          </span>
        ) : row.freshness === 'delayed' ? (
          <span className="kc-logs-feed-stale is-delayed" role="status">
            {freshnessLabel('delayed')}
          </span>
        ) : null}
      </Button>
    </li>
  )
}

export function FeedSummary({ ctx }: { ctx: PanelContext }) {
  const { t } = useLingui()
  const host = usePanelHost()
  const opened = useSelector(host.store, (state) => openSourceIds(state.prefs.connections))
  const { rows, now, service } = useFeedHealth(opened)
  return (
    <div className="kc-logs-feeds" role="group" aria-label={t`行情源`}>
      <span className="kc-logs-feeds-title">{t`行情源`}</span>
      {rows.length === 0 ? (
        <span className="kc-logs-feeds-empty">
          {service.status === 'connected' ? t`没有已开启的行情源` : t`本机服务没连上，看不到行情源`}
        </span>
      ) : (
        <ul>
          {rows.map((row) => (
            <Feed key={row.id} row={row} now={now} ctx={ctx} />
          ))}
        </ul>
      )}
    </div>
  )
}
