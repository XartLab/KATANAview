// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { ChipGroup } from '@katana-ui/react'
import { Inbox } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import {
  ageOf,
  filterRows,
  freshRows,
  kindCounts,
  monitorRows,
  type MonitorKind,
  type MonitorRow,
} from '../../analysis/monitor-feed'
import { now } from '../../connections/clock'
import { inboxClient } from '../../connections/inbox'
import { formatDateTime, formatIso, formatTime, sameDay } from '../../time/format'
import { useDisplayZone } from '../../time/use-display-zone'
import { Button } from '../../ui/Button'
import { usePanelHost } from '../kit/host'
import { PanelState } from '../kit/PanelState'
import type { PanelContext } from '../kit/types'
import { useMonitorFeed } from './use-monitor-feed'
import { useOverflowEdges } from './use-overflow-edges'
import '../../styles/monitor-feed.css'

// 看板的「监控通知」格（#2847，TSP D12）：今天的价格告警触发与 A 股异动排成一列，最近的在上。纯逻辑（认类型、合并、排序、筛）在
// analysis/monitor-feed.ts，出处与比 TSP 多的几处写在那里；取数在 use-monitor-feed.ts（只读收件箱，不另开数据源）。
// 一行：类型徽记（按类型上色，涨跌读 --pnl-up / --pnl-down，跟着用户的涨跌配色设置）、简称与代码、同票同类合并的次数、要点数值、相对时间（悬停看绝对时刻）。
// 点行：换联动品种（ctx.dispatch 的 symbol，同组的面板跟着换，走 controller.panelAction），并把合进这一行的未读条目标已读（收件箱同一份已读状态）。
// 顶上两行：第一行是今天几次、未读数与「收件箱」（一键开收件箱面板看全部）；第二行单独是按类型筛（ChipGroup 单选），占满宽度，
// 放不下时横着滚、被截的一侧渐隐，窄格里折行（#2849 设计评审：不许被未读数与按钮压住、截成半个字）。高频刷新的面不加装饰动效，新行只有一次极轻的底色提示。
// 事件行与类型徽记是通用件，应搬到 KatanaUI（PR 列了：可以并进 MoveFeed，补合并计次、相对时间、未读点）。

/** 相对时间多久重算一次：15 秒，「刚刚」变「1 分钟前」最多晚 15 秒；比这更勤只是白重画。 */
const TICK_MS = 15_000

/** 价格的写法：A 股两位，币价这类小数多的照原样（最多 8 位），带千分位。 */
const priceText = (value: number) =>
  value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 8 })
const percentText = (value: number) => `${value > 0 ? '+' : ''}${value.toFixed(2)}%`

export function MonitorTile({ ctx }: { ctx: PanelContext }) {
  const { t } = useLingui()
  const host = usePanelHost()
  // 时间按显示时区写，「今天」也按它算：时区变了要重画。
  useDisplayZone()
  const feed = useMonitorFeed()
  const [tick, setTick] = useState(() => now())
  useEffect(() => {
    const timer = setInterval(() => setTick(now()), TICK_MS)
    return () => clearInterval(timer)
  }, [])
  // 「现在」取定时器与最近一次拉到的时刻里晚的那个：刚拉到的事件不会写成「几分钟后」，也不在渲染里取时间。
  const time = Math.max(tick, feed.updatedAt ?? 0)

  const rows = useMemo(
    () => (feed.entries ? monitorRows(feed.entries, (at) => sameDay(at, time)) : []),
    [feed.entries, time],
  )
  const counts = useMemo(() => kindCounts(rows), [rows])
  const [chosen, setChosen] = useState<MonitorKind | null>(null)
  // 选的那一类今天没有了（换了一天）就当全部。
  const kind = chosen !== null && counts.some((item) => item.kind === chosen) ? chosen : null
  const shown = filterRows(rows, kind)

  // 新出现的行：跟上一轮的行 id 比（渲染期派生，不在渲染里碰 ref）；第一轮没有新行。
  const ids = useMemo(() => new Set(rows.map((row) => row.id)), [rows])
  const [seen, setSeen] = useState<{ ids: ReadonlySet<string> | null; fresh: ReadonlySet<string> }>({
    ids: null,
    fresh: new Set(),
  })
  if (
    feed.entries !== null &&
    (seen.ids === null || ids.size !== seen.ids.size || rows.some((row) => !seen.ids?.has(row.id)))
  )
    setSeen({ ids, fresh: freshRows(seen.ids, rows) })

  const kindName = (value: MonitorKind): string => {
    switch (value) {
      case 'limit_up':
        return t`涨停`
      case 'limit_broken':
        return t`炸板`
      case 'resealed':
        return t`回封`
      case 'rocket':
        return t`拉升`
      case 'board':
        return t`板块异动`
      case 'alert':
        return t`价格告警`
    }
  }
  const ageText = (at: number) => {
    const age = ageOf(at, time)
    if (age.unit === 'now') return t`刚刚`
    return age.unit === 'm' ? t`${age.value} 分钟前` : t`${age.value} 小时前`
  }
  const whenText = (row: MonitorRow) =>
    row.count > 1
      ? t`${formatDateTime(row.first)} 起，最近一次 ${formatTime(row.at)}，共 ${row.count} 次`
      : formatDateTime(row.at)
  /** 要点：主值（涨跌幅；告警是条件）常在，附值（价格；告警是成交价）格子窄时收起。 */
  const valueParts = (row: MonitorRow): { main: string; extra: string } => {
    if (row.kind === 'alert')
      return { main: row.detail ?? '—', extra: row.price === undefined ? '' : t`成交 ${priceText(row.price)}` }
    return {
      main: row.changePercent === undefined ? '—' : percentText(row.changePercent),
      extra: row.price === undefined ? '' : priceText(row.price),
    }
  }

  const chipRow = useRef<HTMLDivElement>(null)
  const edges = useOverflowEdges(chipRow)
  const unread = rows.reduce((sum, row) => sum + row.unread.length, 0)
  const openInbox = () => host.showPanel('inbox')
  const pick = (row: MonitorRow) => {
    if (row.linkable && row.subject !== ctx.instance.symbol) ctx.dispatch({ type: 'symbol', symbol: row.subject })
    if (row.unread.length > 0)
      void Promise.all(row.unread.map((id) => inboxClient.markRead(id))).then(() => feed.refresh())
  }

  const events = counts.reduce((sum, item) => sum + item.count, 0)
  const bar = (
    <div className="kc-mfeed-bar">
      <span className="kc-mfeed-total">{events > 0 ? t`今天 ${events} 次` : ''}</span>
      {unread > 0 ? <span className="kc-mfeed-unread">{t`未读 ${unread}`}</span> : null}
      <Button
        size="sm"
        className="kc-mfeed-inbox"
        onClick={openInbox}
        aria-label={t`收件箱`}
        title={t`在收件箱里看全部通知`}
      >
        <Inbox aria-hidden="true" />
        <span className="kc-mfeed-inbox-text">{t`收件箱`}</span>
      </Button>
    </div>
  )
  const filter =
    counts.length > 0 ? (
      <div
        ref={chipRow}
        className="kc-mfeed-chiprow"
        data-fade-start={edges.start || undefined}
        data-fade-end={edges.end || undefined}
      >
        <ChipGroup
          className="kc-mfeed-chips"
          label={t`按类型筛选`}
          selection="single"
          items={counts.map((item) => ({ value: item.kind, label: kindName(item.kind), count: item.count }))}
          value={kind === null ? [] : [kind]}
          onValueChange={(next) => setChosen((next[0] as MonitorKind | undefined) ?? null)}
          labels={{ clear: t`看全部类型` }}
        />
      </div>
    ) : null

  if (feed.entries === null)
    return (
      <div className="kc-mfeed">
        {bar}
        {feed.failed ? (
          <PanelState title={t`没有连上本机服务`}>
            <p>{t`监控通知读的是收件箱，收件箱存在本机服务里：用桌面版，或用 pnpm dev:all 起的界面与服务。`}</p>
          </PanelState>
        ) : (
          <PanelState title={t`正在读收件箱`} />
        )}
      </div>
    )

  return (
    <div className="kc-mfeed">
      {bar}
      {filter}
      {feed.failed && feed.updatedAt !== null ? (
        <p className="kc-mfeed-note" role="alert">
          {t`读不到本机服务。列表停在 ${formatDateTime(feed.updatedAt)}`}
        </p>
      ) : null}
      {shown.length === 0 ? (
        <PanelState title={t`今天还没有触发`}>
          <p>
            {t`这里列今天的价格告警触发与 A 股异动（涨停、炸板、回封、快速拉升、板块异动）。A 股异动要连着 A 股数据源，交易时段由本机服务每 30 秒认一轮；价格告警在告警面板里建。`}
          </p>
        </PanelState>
      ) : (
        <ul className="kc-mfeed-list" aria-label={t`监控通知`}>
          {shown.map((row) => {
            const kindLabel = kindName(row.kind)
            const when = whenText(row)
            const value = valueParts(row)
            const times = row.count > 1 ? t`${row.count} 次` : ''
            return (
              <li key={row.id} data-fresh={seen.fresh.has(row.id) || undefined}>
                <button
                  type="button"
                  className="kc-mfeed-row"
                  data-kind={row.kind}
                  data-unread={row.unread.length > 0 || undefined}
                  aria-current={row.linkable && row.subject === ctx.instance.symbol ? 'true' : undefined}
                  aria-label={[kindLabel, row.name, row.code, times, value.main, value.extra, ageText(row.at)]
                    .filter(Boolean)
                    .join(' ')}
                  title={row.linkable ? when : t`${when}。板块异动不换联动品种`}
                  onClick={() => pick(row)}
                >
                  <span className="kc-mfeed-badge" data-tone={row.tone} title={kindLabel}>
                    {kindLabel}
                  </span>
                  <span className="kc-mfeed-who">
                    {row.unread.length > 0 ? <span className="kc-mfeed-dot" role="img" aria-label={t`未读`} /> : null}
                    <span className="kc-mfeed-name">{row.name}</span>
                    {row.code && row.code !== row.name ? <span className="kc-mfeed-code">{row.code}</span> : null}
                    {row.count > 1 ? <span className="kc-mfeed-count">×{row.count}</span> : null}
                  </span>
                  <span className="kc-mfeed-value" data-direction={row.direction}>
                    <span className="kc-mfeed-main">{value.main}</span>
                    {value.extra ? <span className="kc-mfeed-extra">{value.extra}</span> : null}
                  </span>
                  <time className="kc-mfeed-age" dateTime={formatIso(row.at)}>
                    {ageText(row.at)}
                  </time>
                </button>
              </li>
            )
          })}
        </ul>
      )}
      {feed.cutoff !== null && sameDay(feed.cutoff, time) ? (
        <p className="kc-mfeed-note">{t`今天的通知太多，只列最近的；更早的在收件箱里往下翻。`}</p>
      ) : null}
    </div>
  )
}
