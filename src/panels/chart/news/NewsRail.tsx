// SPDX-License-Identifier: AGPL-3.0-only
import { Trans, useLingui } from '@lingui/react/macro'
import { X } from 'lucide-react'
import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react'
import { usePanelRefresh } from '../../../connections/service/use-refresh-settings'
import { Button } from '../../../ui/Button'
import { IconButton } from '../../../ui/IconButton'
import { formatHourMinute, formatMonthDayMinute } from '../../../time/format'
import {
  RAIL_MAX_ROWS,
  directionLabel,
  fetchNewsRows,
  filterParams,
  safeNewsUrl,
  sessionLabel,
  type NewsRow,
} from '../../kit/news/news-data'
import type { PanelContext } from '../../kit/types'
import { useNewsProvider } from '../../kit/news/use-news-provider'
import { useChartZone } from '../../kit/drawing/chart-zone'
import { liveCharts } from '../live-charts'
import {
  daysParams,
  groupByImpact,
  railParams,
  remainingCount,
  setRailTarget,
  useRailTarget,
  type RailTarget,
} from './news-rail'
import { chartPrecision } from '../LiveChart'
import { impactOrder, parseNewsDays, signedPercent } from './news-marks'
import { rangeTooLong } from '../timeframe/range-stats'
import { useNewsMeta } from '../../kit/news/use-news-meta'
import { RangeSummary } from '../timeframe/RangeSummary'

// 图表右侧的事件栏（#2189 第 5 节）：点新闻标记开「那一天」的条目，查询参数跟 GET /api/feed?symbol=&market=&tradeDate= 完全一致，
// 再加上图表设置里的影响类型 / 方向过滤（K 线上的标记用同一份过滤，两边的条数口径一样）。栏头的条数取列表自己的条数。
// 开栏只是把图挤窄，不滚到那一天，不改缩放与价格轴。

type Loaded =
  | { key: string; status: 'ready'; rows: NewsRow[]; more: boolean }
  | { key: string; status: 'error'; reason: string }

/** 取失败后多久自己再试（毫秒）：同 K 线上标记的 RETRY_MS（use-news-marks.ts），也同热门榜（watchlist/use-hot-data.ts）。 */
const RETRY_MS = 30_000

const reasonOf = (error: unknown, fallback: string): string => {
  const text = (error as { reason?: { text?: unknown } } | null)?.reason?.text
  if (typeof text === 'string' && text) return text
  return error instanceof Error && error.message ? error.message : fallback
}

/** 开栏、关栏把图挤窄、放宽那一下，图上的首根和末根不变（规格第 5 节）：改的是柱宽，不是露出几根。 */
const HOLD_MS = 800

function useKeepRangeAcrossRail(id: string, open: boolean) {
  const was = useRef(open)
  useLayoutEffect(() => {
    if (was.current === open) return
    was.current = open
    // 布局效果在栏挂上或拿掉之后、浏览器量新尺寸之前：这时读到的还是挤窄前的范围，钉住它，图量完新宽度就按它写回去。
    const release = liveCharts.get(id)?.holdVisibleRange()
    if (!release) return
    const timer = setTimeout(release, HOLD_MS)
    return () => {
      clearTimeout(timer)
      release()
    }
  }, [id, open])
}

export function NewsRail({ ctx }: { ctx: PanelContext }) {
  const target = useRailTarget(ctx.instance.id)
  // 换了品种，栏头写的标的就对不上了：不显示（下一次点标记会覆盖）。
  const shown = target !== null && target.symbol === ctx.instance.symbol
  useKeepRangeAcrossRail(ctx.instance.id, shown)
  if (!target || !shown) return null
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
  const isRange = target.kind === 'range'
  const tooLong = isRange && rangeTooLong(target.from, target.to)
  const meta = useNewsMeta()
  const key = `${source}|${JSON.stringify(railParams(target, filter))}`
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  // 取失败后点「重试」：数字变了整个重取。
  const [epoch, setEpoch] = useState(0)
  const bodyRef = useRef<HTMLDivElement>(null)
  const [picked, setPicked] = useState<string | null>(null)
  const auto = usePanelRefresh('news')
  const currentProvider = useEffectEvent(() => provider)
  useEffect(() => {
    if (!source || tooLong) return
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
          if (seconds !== null && auto) timer = setTimeout(load, seconds * 1000)
        })
        .catch((error: unknown) => {
          if (controller.signal.aborted) return
          setLoaded({ key, status: 'error', reason: reasonOf(error, t`取数失败，服务没有说原因`) })
          timer = setTimeout(load, RETRY_MS)
        })
    }
    load()
    return () => {
      controller.abort()
      clearTimeout(timer)
    }
    // target、filter 已在 key 里；auto 变了重排定时
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [source, key, tooLong, epoch, auto])

  const current = loaded?.key === key ? loaded : null
  const dates = target.from === target.to ? target.from : `${target.from} ~ ${target.to}`
  const title = current?.status === 'ready' ? t`${dates} · ${current.rows.length} 条` : dates
  const close = () => setRailTarget(ctx.instance.id, null)
  // 总结的脚注：滚到列表里那一行并高亮它。
  const jump = (key: string) => {
    setPicked(key)
    bodyRef.current?.querySelector(`[data-news-key="${CSS.escape(key)}"]`)?.scrollIntoView({ block: 'nearest' })
  }
  return (
    <aside className="kc-news-rail" aria-label={t`当日新闻`}>
      <div className="kc-news-head">
        <span className="kc-news-title-head">{title}</span>
        <IconButton label={t`关闭事件栏`} onClick={close}>
          <X />
        </IconButton>
      </div>
      {isRange && !tooLong && <RangeStatsLine ctx={ctx} stats={target.range} />}
      <div className="kc-news-body" ref={bodyRef}>
        {isRange && current?.status === 'ready' && (
          <RangeSummary
            ctx={ctx}
            target={target}
            params={railParams(target, filter)}
            rows={current.rows}
            more={current.more}
            onJump={jump}
          />
        )}
        {tooLong ? (
          <p className="kc-news-note" role="alert">
            <Trans>区间超过 800 天，取不了</Trans>
          </p>
        ) : !provider ? (
          <p className="kc-news-note">
            <Trans>没有新闻数据源：装新闻包并起新闻服务</Trans>
          </p>
        ) : !current ? (
          <p className="kc-news-note">
            <Trans>正在取新闻…</Trans>
          </p>
        ) : current.status === 'error' ? (
          <p className="kc-news-note" role="alert">
            {current.reason}{' '}
            <Button variant="link" size="sm" onClick={() => setEpoch((value) => value + 1)}>
              {t`重试`}
            </Button>
          </p>
        ) : current.rows.length === 0 ? (
          <p className="kc-news-note">{isRange ? <Trans>这段区间没有新闻</Trans> : <Trans>这一天没有新闻</Trans>}</p>
        ) : isRange ? (
          <>
            {groupByImpact(current.rows, impactOrder(meta.rows, target.market)).map((group) => (
              <section key={group.key} aria-label={group.impact ?? t`未标`}>
                <h3 className="kc-news-group">
                  <span>{group.impact ?? t`未标`}</span>
                  <span className="kc-news-group-count">{group.rows.length}</span>
                </h3>
                <ul className="kc-news-list">
                  {group.rows.map((row) => (
                    <RailRow key={row.key} row={row} zone={zone} picked={picked === row.key} />
                  ))}
                </ul>
              </section>
            ))}
            {current.more && <MoreNote target={target} filter={filter} loaded={current.rows.length} />}
          </>
        ) : (
          <ul className="kc-news-list">
            {current.rows.map((row) => (
              <RailRow key={row.key} row={row} zone={zone} picked={picked === row.key} />
            ))}
            {current.more && (
              <li>
                <MoreNote target={target} filter={filter} loaded={current.rows.length} />
              </li>
            )}
          </ul>
        )}
      </div>
    </aside>
  )
}

/** 还有没取的：写另有多少条（news.days 数出的总数减去已取的；数不出来就只写「还有更多没取」），最多取 RAIL_MAX_ROWS 条。 */
function MoreNote({ target, filter, loaded }: { target: RailTarget; filter: Record<string, string>; loaded: number }) {
  const provider = useNewsProvider('news.days')
  const [total, setTotal] = useState<{ key: string; count: number } | null>(null)
  const key = `${provider?.source}|${JSON.stringify(daysParams(target, filter))}`
  const currentProvider = useEffectEvent(() => provider)
  useEffect(() => {
    const controller = new AbortController()
    currentProvider()
      ?.query('news.days', daysParams(target, filter), controller.signal)
      .then((table) => {
        if (!controller.signal.aborted)
          setTotal({ key, count: parseNewsDays(table.rows).reduce((sum, day) => sum + day.total, 0) })
      })
      .catch(() => {})
    return () => controller.abort()
    // target、filter 已在 key 里
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [key])
  const rest = total?.key === key ? remainingCount(total.count, loaded) : null
  return (
    <p className="kc-news-note">
      {rest === null ? (
        <Trans>还有更多没取（最多取 {RAIL_MAX_ROWS} 条），请加上影响类型或方向的过滤</Trans>
      ) : (
        <Trans>
          另有 {rest} 条没取（最多取 {RAIL_MAX_ROWS} 条），请加上影响类型或方向的过滤
        </Trans>
      )}
    </p>
  )
}

/** 区间的价（图上的 K 线算的）：涨跌写在栏头下面一行，同一个数只写这一处。 */
function RangeStatsLine({ ctx, stats }: { ctx: PanelContext; stats: RailTarget['range'] }) {
  const { t } = useLingui()
  if (!stats)
    return (
      <p className="kc-news-note">
        <Trans>区间涨跌 —（区间里没有载入的 K 线）</Trans>
      </p>
    )
  const digits = chartPrecision(ctx.instance.id)
  const price = (value: number) => value.toFixed(digits)
  const percent = signedPercent(stats.change)
  return (
    <p className="kc-news-stats">
      {t`区间涨跌 ${percent}`}
      <span>
        {t`开 ${price(stats.open)} · 收 ${price(stats.close)} · 高 ${price(stats.high)} · 低 ${price(stats.low)} · ${stats.days} 个交易日`}
      </span>
    </p>
  )
}

function RailRow({
  row,
  zone,
  picked,
}: {
  row: NewsRow
  zone: Parameters<typeof formatHourMinute>[1]
  picked: boolean
}) {
  const { t } = useLingui()
  const link = safeNewsUrl(row.url)
  // 收盘后、盘前、休市的新闻带上完整日期时间（落在下一个交易日的那些，不然看着像时间对不上）。
  const when =
    row.session && row.session !== 'open' ? formatMonthDayMinute(row.time, zone) : formatHourMinute(row.time, zone)
  return (
    <li
      className={picked ? 'kc-news-row is-picked' : 'kc-news-row'}
      data-news-key={row.key}
      aria-current={picked || undefined}
    >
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
