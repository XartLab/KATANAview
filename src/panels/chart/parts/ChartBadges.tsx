// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { Newspaper } from 'lucide-react'
import { useCallback, useState } from 'react'
import { synthesisBase } from '@katanaview/market/resample-feed'
import type { DataSource } from '../../../connections/sources/source-types'
import { Tooltip } from '../../../ui/Tooltip'
import { useChartZone } from '../../kit/drawing/chart-zone'
import { recordedNotes } from '../../kit/order/recorded-text'
import type { PanelContext } from '../../kit/types'
import { useWidthOf } from '../../kit/use-width-of'
import { frameTag } from '../frame-tag'
import { historyEdgeNotes } from '../history-edge'
import { useBookHeatNote } from '../hud/book-heat'
import { intradayCaption, isIntradayMode, useIntradayView } from '../intraday/intraday-view'
import { liveCharts } from '../live-charts'
import { isNativeSeries } from '../LiveChart'
import { newsNoteCompact, useNewsNote } from '../news/news-rail'
import { ReplayStatus, useFollowsReplay } from '../replay/ReplayStatus'
import { CHART_TYPES, chartRule, labelOf, timeframeLabel, tradesFor } from '../shared'
import { useViewNote } from '../timeframe/go-to'
import type { ChartStatus } from '../trade/trade-feed'
import { useFirstBarX } from '../use-first-bar-x'

/** 图右上角的状态牌：加载（非时间柱报今天建到几成）、补历史、实时断线、暂不支持的图型。 */
export function ChartBadges({
  ctx,
  status,
  source,
  onRoot,
}: {
  ctx: PanelContext
  status: ChartStatus | null
  /** 这张图的数据源（原生有哪些 K 线周期、能力声明的 note）；品种还没接上是 null。 */
  source: DataSource | null
  /** 牌子的根节点：图表拿去量，HUD 卡、绘图提示排到它下面，主图例让开它（use-hud-inset.ts）。 */
  onRoot: (element: HTMLDivElement | null) => void
}) {
  const { t } = useLingui()
  const { settings } = ctx
  const viewNote = useViewNote(ctx.instance.id)
  const heatNote = useBookHeatNote(ctx.instance.id)
  const intraday = useIntradayView(ctx.instance.id)
  const replaying = useFollowsReplay(ctx.instance.id)
  const zone = useChartZone(ctx)
  const chartType = settings.chartType
  const timeBars = settings.barType === 'time'
  const notes: string[] = []
  if (status?.building !== undefined) notes.push(t`正在用逐笔建今天的柱 · ${Math.floor(status.building * 100)}%`)
  else if (!status || status.state === 'loading') notes.push(t`正在加载行情…`)
  else if (status.state === 'ready' && !status.live && status.message) notes.push(status.message)
  if (heatNote && status?.state === 'ready') notes.push(heatNote)
  // 图表要的周期数据源没有、由它较细的原生周期合成时，写出来（不让人把合成的柱当成交易所原生的）。
  const nativeBars = source?.nativeBars
  const base = timeBars && nativeBars ? synthesisBase(String(settings.timeframe), nativeBars) : null
  if (base && status?.state === 'ready') notes.push(t`由 ${frameTag(base)} 合成`)
  if (status?.loadingHistory) notes.push(timeBars ? t`正在补更早的 K 线…` : t`正在用逐笔补更早的柱…`)
  if (status?.offline) {
    const { source: from, through, older } = status.offline
    if (older) notes.push(t`更早的 K 线来自本机离线数据（${from}）`)
    else if (through) notes.push(t`本机离线数据（${from}），停在 ${through}`)
    else notes.push(t`本机离线数据（${from}）`)
  }
  if (status?.history) notes.push(status.history)
  if (status?.recorded) notes.push(...recordedNotes(status.recorded))
  // A 股公开数据的分钟线往回翻到头（#3031）：写明是东方财富到哪天、更早的怎么补，两行一块，只在看得到最早那根时出，排在这一摞的最前面。
  // 图上始终只有一摞状态牌：往回拖到头时最早那根常在右边、左边是空的，左边空出来够宽就把整摞挪到最早那根左边的空白里（不压 K 线），
  // 不够宽就留在右上角。
  const exhausted = status?.state === 'ready' && status.exhausted && !status.loadingHistory
  const firstX = useFirstBarX(ctx.instance.id, exhausted)
  const edge = historyEdgeNotes({
    source,
    interval: timeBars ? String(settings.timeframe) : null,
    exhausted: exhausted && firstX !== null,
    first: liveCharts.get(ctx.instance.id)?.mainSeries().bars()[0]?.time ?? null,
  })
  if (edge) notes.unshift(edge.join('\n'))
  // 往左补的这一页没取到（#3032）：跟「到头」不同，写原因、说再往回拖能重试；排在这一摞最前。
  const historyError = status?.state === 'ready' ? status.historyError : undefined
  if (historyError) notes.unshift(t`更早的这次没取到（${historyError}），再往回拖可以重试`)
  const aside = edge !== null && firstX !== null && firstX >= EDGE_ASIDE_MIN ? firstX : null
  if (viewNote) notes.push(viewNote)
  // 分时（K16）：纵轴的基准是哪一天的昨收、只取到几日，常驻在图头。
  if (intraday && isIntradayMode(settings)) notes.push(...intradayCaption(intraday))
  const newsNote = useNewsNote(ctx.instance.id)
  // 窄的图上新闻说明缩成图标（悬停出全文，提示出在下面：出在左边会盖住主图例），不挤主图例；宽的照常写全文（news-rail.ts 的 NEWS_NOTE_FULL_MIN）。
  const [root, setRoot] = useState<HTMLDivElement | null>(null)
  const compact = newsNoteCompact(useWidthOf(root?.parentElement ?? null))
  const attach = useCallback(
    (element: HTMLDivElement | null) => {
      setRoot(element)
      onRoot(element)
    },
    [onRoot],
  )
  // 整摞挪到左边空白时不占右上角：HUD 卡、绘图提示不用再给它让位。
  const attachAside = useCallback(
    (element: HTMLDivElement | null) => {
      setRoot(element)
      onRoot(null)
    },
    [onRoot],
  )
  // 到头的说明出来时新闻的说明让位（同一摞里只留要紧的，走查里两块叠在一个角上，主会话 2026-12-23 定）。
  const news = edge ? null : newsNote
  if (news && !compact) notes.push(news)
  if (!isNativeSeries(chartType)) notes.push(t`${labelOf(CHART_TYPES, chartType)} 要逐笔成交，下一步做；先按蜡烛画`)
  const trades = tradesFor(settings, ctx.instance.config.layers)
  if (trades && timeBars && !chartRule(settings, ctx.instance.config.layers))
    notes.push(
      chartType === 'footprint'
        ? t`${trades}要逐笔，只到日线（${timeframeLabel(ctx)} 的柱跨天）；先按蜡烛画`
        : t`${trades}要逐笔，只到日线（${timeframeLabel(ctx)} 的柱跨天）；先按 K 线算`,
    )
  // 买卖量里含补推的方向时写明（设置 › 数据源 › 补推主动方向），不让人把推断当成交易所给的。
  if (settings.inferSide === true && chartRule(settings, ctx.instance.config.layers)) notes.push(t`方向含推断`)
  const newsIcon = news !== null && compact
  if (notes.length === 0 && !replaying && !newsIcon) return null
  return (
    <div
      className={aside === null ? 'kc-chart-badges' : 'kc-chart-badges kc-chart-badges-aside'}
      role="status"
      ref={aside === null ? attach : attachAside}
      style={aside === null ? undefined : { left: aside - EDGE_ASIDE_GAP, maxWidth: aside - 2 * EDGE_ASIDE_GAP }}
    >
      <ReplayStatus panelId={ctx.instance.id} zone={zone} />
      {notes.map((note) => (
        <span key={note}>{note}</span>
      ))}
      {newsIcon && news && (
        <Tooltip label={news} side="bottom">
          <span className="kc-chart-badge-icon" tabIndex={0} aria-label={news}>
            <Newspaper aria-hidden />
          </span>
        </Tooltip>
      )}
    </div>
  )
}

/**
 * 状态牌整摞挪进最早那根左边的空白时，那片空白至少多宽（像素）：去掉两边的间距剩 136 像素，caption 字号 12 像素一行还能放 11 个字，
 * 说明折成六七行也还在最早那根左边、不压 K 线。再窄就只能进右上角的状态牌（那里会压住右上角的柱，走查第三轮在 720 宽的窗口里看到过）。
 */
const EDGE_ASIDE_MIN = 160
/** 整摞贴在最早那根左边时，离它、离绘图区左边各留多少（像素）。 */
const EDGE_ASIDE_GAP = 12
