// SPDX-License-Identifier: AGPL-3.0-only
import { Trans, useLingui } from '@lingui/react/macro'
import { X } from 'lucide-react'
import { useEffect, useEffectEvent, useState } from 'react'
import { IconButton } from '../../ui/IconButton'
import { formatHourMinute, formatMonthDayMinute } from '../../time/format'
import {
  RAIL_MAX_ROWS,
  directionLabel,
  fetchNewsRows,
  filterParams,
  safeNewsUrl,
  sessionLabel,
  type NewsRow,
} from '../kit/news-data'
import type { PanelContext } from '../kit/types'
import { useNewsProvider } from '../kit/use-news-provider'
import { useChartZone } from '../kit/chart-zone'
import { railParams, setRailTarget, useRailTarget, type RailTarget } from './news-rail'

// 图表右侧的事件栏（#2189 第 5 节）：点新闻标记开「那一天」的条目，查询参数跟 GET /api/feed?symbol=&market=&tradeDate= 完全一致，
// 再加上图表设置里的影响类型 / 方向过滤（K 线上的标记用同一份过滤，两边的条数口径一样）。栏头的条数取列表自己的条数。
// 开栏只是把图挤窄，不滚到那一天，不改缩放与价格轴。

type Loaded =
  | { key: string; status: 'ready'; rows: NewsRow[]; more: boolean }
  | { key: string; status: 'error'; reason: string }

const reasonOf = (error: unknown, fallback: string): string => {
  const text = (error as { reason?: { text?: unknown } } | null)?.reason?.text
  if (typeof text === 'string' && text) return text
  return error instanceof Error && error.message ? error.message : fallback
}

export function NewsRail({ ctx }: { ctx: PanelContext }) {
  const target = useRailTarget(ctx.instance.id)
  // 换了品种，栏头写的标的就对不上了：不显示（下一次点标记会覆盖）。
  if (!target || target.symbol !== ctx.instance.symbol) return null
  return <RailBody ctx={ctx} target={target} />
}

function RailBody({ ctx, target }: { ctx: PanelContext; target: RailTarget }) {
  const { t } = useLingui()
  const provider = useNewsProvider('news.feed')
  const zone = useChartZone(ctx)
  const impact = Array.isArray(ctx.settings.newsImpact) ? (ctx.settings.newsImpact as string[]) : []
  const direction = Array.isArray(ctx.settings.newsDirection) ? (ctx.settings.newsDirection as string[]) : []
  const filter = filterParams(impact, direction)
  const source = provider?.source ?? null
  const key = `${source}|${JSON.stringify(railParams(target, filter))}`
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const currentProvider = useEffectEvent(() => provider)
  useEffect(() => {
    if (!source) return
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    const load = () => {
      const current = currentProvider()
      if (!current) return
      const seconds = current.spec.refresh.kind === 'interval' ? current.spec.refresh.seconds : null
      fetchNewsRows(current.query, railParams(target, filter), controller.signal, RAIL_MAX_ROWS)
        .then((page) => {
          if (controller.signal.aborted) return
          setLoaded({ key, status: 'ready', rows: page.rows, more: page.more })
          if (seconds !== null) timer = setTimeout(load, seconds * 1000)
        })
        .catch((error: unknown) => {
          if (controller.signal.aborted) return
          setLoaded({ key, status: 'error', reason: reasonOf(error, t`取数失败，服务没有说原因`) })
        })
    }
    load()
    return () => {
      controller.abort()
      clearTimeout(timer)
    }
    // target、filter 已在 key 里
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [source, key])

  const current = loaded?.key === key ? loaded : null
  const dates = target.from === target.to ? target.from : `${target.from} ~ ${target.to}`
  const title = current?.status === 'ready' ? t`${dates} · ${current.rows.length} 条` : dates
  const close = () => setRailTarget(ctx.instance.id, null)
  return (
    <aside className="kc-news-rail" aria-label={t`当日新闻`}>
      <div className="kc-news-head">
        <span className="kc-news-title-head">{title}</span>
        <IconButton label={t`关闭事件栏`} onClick={close}>
          <X />
        </IconButton>
      </div>
      <div className="kc-news-body">
        {!provider ? (
          <p className="kc-news-note">
            <Trans>没有新闻数据源：装新闻包并起新闻服务</Trans>
          </p>
        ) : !current ? (
          <p className="kc-news-note">
            <Trans>正在取新闻…</Trans>
          </p>
        ) : current.status === 'error' ? (
          <p className="kc-news-note" role="alert">
            {current.reason}
          </p>
        ) : current.rows.length === 0 ? (
          <p className="kc-news-note">
            <Trans>这一天没有新闻</Trans>
          </p>
        ) : (
          <ul className="kc-news-list">
            {current.rows.map((row) => (
              <RailRow key={row.key} row={row} zone={zone} />
            ))}
            {current.more && (
              <li className="kc-news-note">
                <Trans>还有更多没取（最多取 {RAIL_MAX_ROWS} 条），请加上影响类型或方向的过滤</Trans>
              </li>
            )}
          </ul>
        )}
      </div>
    </aside>
  )
}

function RailRow({ row, zone }: { row: NewsRow; zone: Parameters<typeof formatHourMinute>[1] }) {
  const { t } = useLingui()
  const link = safeNewsUrl(row.url)
  // 收盘后、盘前、休市的新闻带上完整日期时间（落在下一个交易日的那些，不然看着像时间对不上）。
  const when =
    row.session && row.session !== 'open' ? formatMonthDayMinute(row.time, zone) : formatHourMinute(row.time, zone)
  return (
    <li className="kc-news-row">
      <div className="kc-news-meta">
        {row.session ? `${sessionLabel(row.session)} · ${when}` : when}
        <span className="kc-news-source">{row.source}</span>
      </div>
      <div className="kc-news-title">
        {link ? (
          <a href={link} target="_blank" rel="noopener noreferrer">
            {row.title}
          </a>
        ) : (
          row.title
        )}
      </div>
      <div className="kc-news-tags">
        {row.tagged ? (
          <>
            <span className="kc-news-tag">{row.impact ?? '—'}</span>
            <span className="kc-news-tag">{row.direction ? directionLabel(row.direction) : '—'}</span>
          </>
        ) : (
          <span className="kc-news-tag">{t`未标`}</span>
        )}
        {row.sourcesCount > 1 && (
          <span className="kc-news-tag" title={row.memberSources.join(', ')}>
            {t`${row.sourcesCount} 源`}
          </span>
        )}
      </div>
    </li>
  )
}
