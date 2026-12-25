// SPDX-License-Identifier: AGPL-3.0-only
import { ROTATION_WINDOW_MIN } from '@katanaview/market/cn-board-intraday'
import { useLingui } from '@lingui/react/macro'
import {
  useEffect,
  useEffectEvent,
  useId,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react'
import type { Problem } from '../../i18n/problem'
import { IconButton } from '../../ui/IconButton'
import { ReasonText } from '../../ui/ReasonText'
import { Segmented } from '../../ui/Segmented'
import { Select } from '../../ui/Select'
import {
  bySide,
  clip,
  clockOfMinute,
  domainOf,
  layoutLabels,
  lineColor,
  niceTicks,
  pointAt,
  pickLabels,
  polylinePoints,
  segmentsOf,
  sortRank,
  valueOf,
  X_TICKS,
  type Line,
  type Metric,
  type RankSort,
  type Side,
} from '../board-rotation-model'
import { cnAmountText, formatValue, plainText } from '../format'
import type { TableRow } from '../table-rows'
import { BoardBandsView } from './BoardBandsView'
import '../../styles/board-rotation.css'

// 板块盘中轮动件的画法（TSP L16、复盘吧 Z103）：左边主图（选中板块的累计涨跌幅或累计净流入，叠一条淡的指数虚线，右端直接贴名字），
// 右边（窄格在下面）是切换走势小图与榜单。悬停一条线高亮、其余变淡，十字线读出那一分钟所有画出来的板块的排序；拖动或播放时间游标看任一分钟。
// 纯计算在 board-rotation-model.ts。手写 SVG：仓库里没有能叠 20 条线、右端标签让位、带重放的现成图件（应搬到 KatanaUI，见 PR 正文）。

/** 重放走完全天用几秒。依据：复盘吧 Z103 的「12 秒走势重放」（首页模板说明，2026-08-21 记，docs/parity/fupanba.md）。 */
const REPLAY_MS = 12_000
/** 宽格的分界（px）：窄于它时切换走势与榜单放到图下面。依据：右栏 260px + 主图至少 440px 才放得下 20 条线的右端标签，推导。 */
const WIDE_MIN = 700
const RIGHT_COLUMN = 260
/** 标签行高（px）：--text-caption 的字号 11px 加上下各 1px，推导。 */
const LABEL_GAP = 13
/** 地平带画法里行区之外的高（px）：上面读数 44、图例 28、横轴 18、下面答案 96 加间距，2026-12-24 在浏览器里量。 */
const BANDS_CHROME = 200
const PAD = { left: 46, top: 8, bottom: 20 }

export type RotationPoint = { m: number; value: number | null; window: number | null; clock: string }

export type BoardRotationProps = {
  lines: readonly Line[]
  linesReason?: string | Problem | null
  rotation: readonly RotationPoint[]
  rank: readonly TableRow[]
  rankReason?: string | Problem | null
  /** 指数线：交易分钟与涨跌幅（小数）。 */
  index: readonly { m: number; change: number }[]
  indexName?: string
  asOf: number | null
  incomplete?: string
  metric: Metric
  /** 手里这份曲线是按哪个量取的；换了曲线、新的一份还没到时跟 metric 不同。不给同 metric。 */
  shownMetric?: Metric
  /** 正在重取：图照画，淡一点。 */
  pending?: boolean
  onMetric?: (metric: Metric) => void
  side: Side
  onSide?: (side: Side) => void
  /** 画法：bands 地平带（一个板块一行），lines 曲线（叠在一张图上）。 */
  view?: 'bands' | 'lines'
  onView?: (view: string) => void
  boardType: string
  onBoardType?: (type: string) => void
  indexSymbol: string
  indexOptions: readonly (readonly [string, string])[]
  onIndex?: (symbol: string) => void
  onPick?: (name: string) => void
}

function useSize<T extends HTMLElement>() {
  const ref = useRef<T>(null)
  const [size, setSize] = useState({ width: 0, height: 0 })
  useEffect(() => {
    const node = ref.current
    if (!node) return
    const observer = new ResizeObserver(([entry]) => {
      if (!entry) return
      const { width, height } = entry.contentRect
      setSize((old) =>
        Math.abs(old.width - width) < 0.5 && Math.abs(old.height - height) < 0.5 ? old : { width, height },
      )
    })
    observer.observe(node)
    return () => observer.disconnect()
  }, [])
  return [ref, size] as const
}

const num = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null)
const pct = (value: number | null, digits = 2) => formatValue(value, 'percent', { signed: true, digits }).text
const money = (value: number | null) => (value === null ? '—' : cnAmountText(value, true))
/** 纵轴刻度的字：金额照 A 股的万 / 亿写、去掉小数尾巴的 0（「40.00亿」写「40亿」），涨跌幅按步长定小数位，左边 46px 放得下。 */
function tickText(tick: number, flow: boolean, ticks: readonly number[]): string {
  if (flow) return cnAmountText(tick).replace(/\.(\d*?)0+(?=\D*$)/, (_, kept: string) => (kept ? `.${kept}` : ''))
  const step = ticks.length > 1 ? Math.abs(ticks[1]! - ticks[0]!) : 0.01
  return `${(tick * 100).toFixed(step < 0.001 ? 2 : step < 0.01 ? 1 : 0)}%`
}
const show = (value: number | null, metric: Metric) => (metric === 'flow' ? money(value) : pct(value))

export function BoardRotationView(props: BoardRotationProps) {
  const { t } = useLingui()
  const [rootRef, root] = useSize<HTMLDivElement>()
  const [chartRef, chart] = useSize<HTMLDivElement>()
  const [hoverCode, setHoverCode] = useState<string | null>(null)
  /** 游标（交易分钟）：悬停、拖动或重放时有；null 是看最新。 */
  const [cursor, setCursor] = useState<number | null>(null)
  const [pinned, setPinned] = useState(false)
  const [playing, setPlaying] = useState(false)
  const [rankSort, setRankSort] = useState<RankSort>('activity')
  /** 正在按住拖动游标（跟「已钉住」分开：钉住后松开的悬停不挪游标，拖动才挪）。 */
  const dragging = useRef(false)
  // 裁剪路径的 id 每个实例一份：一个工作区开两格时，固定的 id 会让后一格用前一格的裁剪（#2677 Codex P2）。useId 的冒号在 url(#…) 里不安全，去掉。
  const clipId = `kc-br-clip-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`
  const { side } = props
  const metric = props.shownMetric ?? props.metric
  const bandsView = props.view !== 'lines'

  const lines = useMemo(() => bySide(props.lines, side), [props.lines, side])
  const groupIndex = useMemo(() => {
    const counts = new Map<string, number>()
    const index = new Map<string, { i: number; group: Line['group'] }>()
    for (const line of lines) {
      const i = counts.get(line.group) ?? 0
      counts.set(line.group, i + 1)
      index.set(line.code, { i, group: line.group })
    }
    return { counts, index }
  }, [lines])
  const colorOf = (line: Line) => {
    const at = groupIndex.index.get(line.code)!
    return lineColor(at.group, at.i, groupIndex.counts.get(at.group) ?? 1)
  }
  const indexPoints = props.index
  const lastM = useMemo(() => Math.max(0, ...lines.flatMap((line) => line.points.map((point) => point.m))), [lines])
  const firstM = useMemo(() => {
    const ms = lines.flatMap((line) => line.points.map((point) => point.m))
    return ms.length === 0 ? 0 : Math.min(...ms)
  }, [lines])

  // 重放：游标从当天第一份快照匀速走到最后一份，REPLAY_MS 走完；走到头停在那儿。时间本来就是匀速的，不加缓动。
  const step = useEffectEvent((elapsed: number) => {
    const m = firstM + ((lastM - firstM) * elapsed) / REPLAY_MS
    setCursor(Math.min(lastM, m))
    if (m >= lastM) setPlaying(false)
  })
  useEffect(() => {
    if (!playing) return
    let frame = 0
    const start = performance.now()
    const tick = (now: number) => {
      step(now - start)
      frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [playing])

  const wide = root.width >= WIDE_MIN
  const labelChars = Math.max(3, Math.min(8, Math.floor((chart.width * 0.24 - 46) / 11)))
  const gutter = Math.round(labelChars * 11 + 54)
  const plot = {
    left: PAD.left,
    right: Math.max(PAD.left + 40, chart.width - gutter),
    top: PAD.top,
    bottom: Math.max(PAD.top + 40, chart.height - PAD.bottom),
  }
  const x = (m: number) => plot.left + ((plot.right - plot.left) * m) / 240
  const values = [
    ...lines.flatMap((line) =>
      line.points.map((point) => valueOf(point, metric)).filter((v): v is number => v !== null),
    ),
    ...(metric === 'change' ? indexPoints.map((point) => point.change) : []),
  ]
  const domain = domainOf(values)
  const y = (value: number) => plot.bottom - ((plot.bottom - plot.top) * (value - domain[0])) / (domain[1] - domain[0])
  // 净流入模式下指数线按自己的涨跌幅缩放，但 0 对齐主图的 0 轴（涨在 0 上、跌在 0 下，一眼看出大盘与资金同不同向）；
  // 最大的涨跌幅占到 0 轴到较近边框的九成。读数在十字线的小卡里。
  const indexPeak = Math.max(1e-6, ...indexPoints.map((point) => Math.abs(point.change)))
  const indexScale = (Math.min(y(0) - plot.top, plot.bottom - y(0)) * 0.9) / indexPeak
  const yIndex = (value: number) => (metric === 'change' ? y(value) : y(0) - value * indexScale)
  const picked = props.lines.find((line) => line.pinned) ?? null
  const at = cursor ?? lastM
  // 悬停时其余的线淡到看得出却不抢眼；联动选中的板块只加粗它、其余稍淡，不让整张图一直暗着。
  const focusClass = (code: string) =>
    hoverCode !== null
      ? code === hoverCode
        ? ' is-hot'
        : ' is-dim'
      : picked === null
        ? ''
        : code === picked.code
          ? ' is-hot'
          : ' is-soft'
  // 拖动或重放（钉住游标）时只画到游标那一分钟，像当时看到的那样；只是悬停不裁，后面的走势照常看得见。
  const clipAt = pinned && cursor !== null ? cursor : null
  const highlight = hoverCode ?? picked?.code ?? null

  // 右端标签：每条线在游标那一分钟（没有游标是最后一点）的读数；放不下的按离 0 远近丢、合成「+N」。
  // 标签贴在线尾（盘中线尾在图中间，右边是还没到的时段）：线尾后面放得下就放那儿，放不下才进右边的标签栏，引线短。
  const labelX = Math.min(x(clipAt ?? lastM) + 12, plot.right + 8)
  // 每组只常显前 5 个名字加悬停 / 选中的那条，其余在那一组标签末尾合成「+N」，靠悬停读（#2677 评审：一串标签堆在零轴、引线又长又斜读不出谁对谁）。
  const labels = (() => {
    const candidates = lines.flatMap((line) => {
      const point = pointAt(line, at) ?? (cursor === null ? (line.points.at(-1) ?? null) : null)
      const value = point ? valueOf(point, metric) : null
      return value === null
        ? []
        : [{ key: line.code, group: line.group, value, keep: line.code === highlight || line.code === picked?.code }]
    })
    const { shown, more } = pickLabels(candidates)
    const items = shown.map((item) => ({
      key: item.key,
      y: y(item.value),
      priority: (item.keep || item.group === 'pinned' ? 1e18 : 0) + Math.abs(item.value),
    }))
    // 「+N」放在那一组离 0 最近的那个名字再往 0 那边一行，跟着组走。
    for (const group of ['top', 'bottom'] as const) {
      const count = more[group]
      if (!count) continue
      const inner = shown
        .filter((item) => item.group === group)
        .sort((a, b) => Math.abs(a.value) - Math.abs(b.value))[0]
      if (!inner) continue
      items.push({ key: `more:${group}`, y: y(inner.value) + (group === 'top' ? 1 : -1), priority: 1e17 })
    }
    const { placed, hidden } = layoutLabels(items, { gap: LABEL_GAP, top: plot.top + 5, bottom: plot.bottom - 2 })
    return { placed, hidden, more, value: new Map(candidates.map((item) => [item.key, item.value])) }
  })()

  /** 指针所在的交易分钟（夹在当天第一份与最后一份之间）。 */
  const minuteAt = (px: number) =>
    Math.round(Math.max(0, Math.min(lastM, ((px - plot.left) / (plot.right - plot.left)) * 240)))
  const onMove = (event: ReactPointerEvent<SVGSVGElement>) => {
    if (playing) return
    const box = event.currentTarget.getBoundingClientRect()
    const px = event.clientX - box.left
    const py = event.clientY - box.top
    const m = Math.max(0, Math.min(lastM, ((px - plot.left) / (plot.right - plot.left)) * 240))
    // 拖动中游标跟着指针走（钉住的位置随之移动）；只是钉住、没在拖时，悬停不挪游标；都没有时游标就是悬停的那一分钟（#2677 Codex P2）。
    if (dragging.current) setCursor(minuteAt(px))
    else if (!pinned) setCursor(px >= plot.left && px <= plot.right ? Math.round(m) : null)
    // 悬停哪条线：游标那一分钟纵向最近、8px 以内的那条。
    let best: { code: string; d: number } | null = null
    for (const line of lines) {
      const point = pointAt(line, m)
      const value = point ? valueOf(point, metric) : null
      if (value === null) continue
      const d = Math.abs(y(value) - py)
      if (d <= 8 && (!best || d < best.d)) best = { code: line.code, d }
    }
    if (px <= plot.right) setHoverCode(best?.code ?? null)
  }

  const readout = useMemo(() => {
    if (cursor === null) return null
    return lines
      .flatMap((line) => {
        const point = pointAt(line, cursor)
        const value = point ? valueOf(point, metric) : null
        return point && value !== null ? [{ line, point, value }] : []
      })
      .sort((a, b) => b.value - a.value)
  }, [cursor, lines, metric])

  const rotationPoints = props.rotation
  const rotationAt = [...rotationPoints].reverse().find((point) => point.m <= at) ?? null
  const sortedRank = useMemo(() => sortRank(props.rank, rankSort), [props.rank, rankSort])
  const rankWindow = num(props.rank[0]?.window)
  const flowWord = metric === 'flow'
  const sideOptions: (readonly [string, string])[] = [
    ['all', t`全部`],
    ['top', flowWord ? t`流入` : t`领涨`],
    ['bottom', flowWord ? t`流出` : t`领跌`],
  ]
  const hiddenCount = labels.hidden.length
  const empty = lines.length === 0

  // 哪一天：休市、开盘前看的是上一个交易日，日期写出来，不让人当成今天。
  const dayText = props.asOf === null ? '' : `${new Date(props.asOf + 8 * 3_600_000).toISOString().slice(5, 10)} `
  const toolbar = (
    <div className="kc-br-bar">
      <Segmented
        size="sm"
        label={t`板块类型`}
        value={props.boardType}
        options={[
          ['industry', t`行业`],
          ['concept', t`概念`],
        ]}
        onValue={(value) => props.onBoardType?.(value)}
      />
      <Segmented
        size="sm"
        label={t`曲线`}
        value={props.metric}
        options={[
          ['flow', t`净流入`],
          ['change', t`涨跌幅`],
        ]}
        onValue={(value) => props.onMetric?.(value as Metric)}
      />
      <Segmented
        size="sm"
        label={t`显示哪些板块`}
        value={side}
        options={sideOptions}
        onValue={(value) => props.onSide?.(value as Side)}
      />
      <Segmented
        size="sm"
        label={t`画法`}
        value={bandsView ? 'bands' : 'lines'}
        options={[
          ['bands', t`地平带`],
          ['lines', t`曲线`],
        ]}
        onValue={(value) => props.onView?.(value)}
      />
      {bandsView ? null : (
        <Select
          label={t`叠加指数`}
          value={props.indexSymbol}
          options={props.indexOptions}
          onValue={(value) => props.onIndex?.(value)}
          width={96}
        />
      )}
      <span className="kc-br-spacer" />
      <IconButton
        label={playing ? t`停止重放` : t`重放当天走势`}
        title={playing ? t`停止重放` : t`用 12 秒重放当天走势`}
        disabled={empty}
        onClick={() => {
          if (playing) {
            setPlaying(false)
            return
          }
          setPinned(true)
          setPlaying(true)
        }}
      >
        <span aria-hidden="true" className="kc-br-play">
          {playing ? '■' : '▶'}
        </span>
      </IconButton>
      <span className="kc-br-clock" aria-live="off">
        {dayText}
        {cursor !== null
          ? clockOfMinute(cursor)
          : props.asOf === null
            ? ''
            : lastM >= 240
              ? t`全天`
              : t`截至 ${clockOfMinute(lastM)}`}
      </span>
    </div>
  )

  const narrowPlot = plot.right - plot.left < 400
  const ticks = niceTicks(domain, Math.max(4, Math.floor((plot.bottom - plot.top) / 56)))
  const svg = (
    <svg
      className="kc-br-svg"
      width={chart.width}
      height={chart.height}
      role="img"
      aria-label={flowWord ? t`板块盘中净流入曲线，${lines.length} 条` : t`板块盘中涨跌幅曲线，${lines.length} 条`}
      onPointerMove={(event) => {
        // 重放中按下就停（onPointerDown），之后的拖动照常走 onMove。
        if (playing && dragging.current) setPlaying(false)
        onMove(event)
      }}
      onPointerLeave={() => {
        setHoverCode(null)
        if (!pinned) setCursor(null)
      }}
      onPointerDown={(event) => {
        if (playing) setPlaying(false)
        setPinned(true)
        // 按住拖：捕获指针，拖出图外也一直跟；松开留在最后的位置（钉住）。重放停下后同样能拖。
        dragging.current = true
        event.currentTarget.setPointerCapture?.(event.pointerId)
        const box = event.currentTarget.getBoundingClientRect()
        setCursor(minuteAt(event.clientX - box.left))
      }}
      onPointerUp={(event) => {
        dragging.current = false
        if (event.currentTarget.hasPointerCapture?.(event.pointerId))
          event.currentTarget.releasePointerCapture(event.pointerId)
      }}
      onPointerCancel={() => {
        dragging.current = false
      }}
      onDoubleClick={() => {
        setPinned(false)
        setCursor(null)
      }}
    >
      <defs>
        <clipPath id={clipId}>
          <rect
            x={plot.left}
            y={0}
            width={Math.max(0, (clipAt !== null ? x(clipAt) : plot.right) - plot.left + 1)}
            height={chart.height}
          />
        </clipPath>
      </defs>
      {ticks.map((tick) => (
        <g key={tick} className={tick === 0 ? 'kc-br-zero' : 'kc-br-grid'}>
          <line x1={plot.left} x2={plot.right} y1={y(tick)} y2={y(tick)} />
          <text x={plot.left - 6} y={y(tick)} dy="0.32em" textAnchor="end">
            {tickText(tick, flowWord, ticks)}
          </text>
        </g>
      ))}
      {X_TICKS.map(([m, label]) => (
        <g key={m} className="kc-br-xtick">
          <line x1={x(m)} x2={x(m)} y1={plot.top} y2={plot.bottom} />
          <text x={x(m)} y={plot.bottom + 14} textAnchor={m === 0 ? 'start' : m === 240 ? 'end' : 'middle'}>
            {plot.right - plot.left < 360 && m === 120 ? '11:30' : label}
          </text>
        </g>
      ))}
      {indexPoints.length > 1 && (
        <polyline
          className="kc-br-index"
          clipPath={`url(#${clipId})`}
          points={indexPoints.map((point) => `${x(point.m)},${yIndex(point.change)}`).join(' ')}
        />
      )}
      <g clipPath={`url(#${clipId})`}>
        {lines.map((line) =>
          segmentsOf(line.points, metric).map((segment, i) => (
            <polyline
              key={`${line.code}-${i}`}
              data-name={line.name}
              className={`kc-br-line${focusClass(line.code)}`}
              style={{ stroke: colorOf(line) }}
              points={polylinePoints(segment, metric, x, y)}
              onPointerEnter={() => setHoverCode(line.code)}
            />
          )),
        )}
      </g>
      {cursor !== null && (
        <line className="kc-br-cursor" x1={x(cursor)} x2={x(cursor)} y1={plot.top} y2={plot.bottom} />
      )}
      {labels.placed.map((label) => {
        if (label.key.startsWith('more:')) {
          const group = label.key.slice(5) as 'top' | 'bottom'
          return (
            <g key={label.key}>
              <title>{t`这一组其余的线没标名字，悬停线或看十字线读数`}</title>
              <text className="kc-br-more" x={labelX} y={label.y} dy="0.32em">
                {t`+${labels.more[group] ?? 0} 条`}
              </text>
            </g>
          )
        }
        const line = lines.find((item) => item.code === label.key)!
        const value = labels.value.get(label.key) ?? null
        const ex = (clipAt !== null ? x(clipAt) : x(pointAt(line, at)?.m ?? line.points.at(-1)!.m)) + 2
        const lx = labelX
        return (
          <g
            key={label.key}
            className={`kc-br-label${focusClass(label.key)}`}
            onPointerEnter={() => setHoverCode(label.key)}
            onPointerLeave={() => setHoverCode(null)}
            onClick={() => props.onPick?.(line.name)}
          >
            <title>{`${line.name} ${show(value, metric)}`}</title>
            <polyline
              points={`${ex},${label.target} ${lx - 4},${label.target} ${lx - 1},${label.y}`}
              style={{ stroke: colorOf(line) }}
            />
            <text x={lx} y={label.y} dy="0.32em" style={{ fill: colorOf(line) }}>
              {clip(line.name, labelChars)}
              <tspan className="kc-br-label-value" dx={4}>
                {flowWord ? money(value) : pct(value, 1)}
              </tspan>
            </text>
          </g>
        )
      })}
      {indexPoints.length > 1 ? (
        <text className="kc-br-index-name" x={plot.left + 4} y={plot.top + 10}>
          {narrowPlot
            ? t`${props.indexName ?? ''}（虚线）`
            : flowWord
              ? t`${props.indexName ?? ''}（虚线，按自身涨跌幅缩放）`
              : t`${props.indexName ?? ''}（虚线）`}
        </text>
      ) : null}
      {hiddenCount > 0 ? (
        <text className="kc-br-more" x={plot.left + 4} y={plot.top + 24}>
          <title>{t`挤不下的线没标名字，悬停线或看十字线读数`}</title>
          {t`另 ${hiddenCount} 条没标名`}
        </text>
      ) : null}
    </svg>
  )

  const indexAt =
    cursor === null
      ? null
      : ([...indexPoints].reverse().find((point) => point.m <= cursor && cursor - point.m <= 2)?.change ?? null)
  // 小卡放游标左边（右边贴着线尾标签）；左边放不下才靠到图的右边框，离标签远。小卡约 240px 宽（board-rotation.css）。
  const tipLeft = cursor !== null && x(cursor) - plot.left > 250
  const tooltip =
    readout && readout.length > 0 && cursor !== null ? (
      <div
        className={`kc-br-tip${tipLeft ? ' is-left' : ''}`}
        style={tipLeft ? { left: x(cursor) - 12 } : { right: Math.max(4, chart.width - plot.right) }}
        role="status"
      >
        <div className="kc-br-tip-head">
          <span>
            {clockOfMinute(cursor)}
            {indexAt !== null ? (
              <span className="kc-br-tip-index">{` ${props.indexName ?? ''} ${pct(indexAt)}`}</span>
            ) : null}
          </span>
          {pinned && !playing ? <span className="kc-br-tip-hint">{t`双击回到最新`}</span> : null}
        </div>
        <ol>
          {readout.slice(0, 20).map(({ line, point, value }) => (
            <li key={line.code} className={line.code === highlight ? 'is-hot' : undefined}>
              <i style={{ background: colorOf(line) }} />
              <span className="kc-br-tip-name">{line.name}</span>
              <span className="kc-br-tip-rank">{point.rank === null ? '' : `#${point.rank}`}</span>
              <span className="kc-br-tip-value">{show(value, metric)}</span>
            </li>
          ))}
        </ol>
      </div>
    ) : null

  const rotationChart = (
    <div className="kc-br-rot">
      <div className="kc-br-rot-head">
        <span>{t`切换走势`}</span>
        <span
          className="kc-br-rot-read"
          title={
            rotationAt?.window !== null && rotationAt?.window !== undefined && rotationAt.window < ROTATION_WINDOW_MIN
              ? t`对照 ${rotationAt.window} 分钟前（开盘不满 1 小时，拿当天最早一份比）`
              : undefined
          }
        >
          {rotationAt && rotationAt.value !== null
            ? t`${rotationAt.clock} 换血 ${Math.round(rotationAt.value * 100)}%`
            : '—'}
        </span>
      </div>
      <RotationSpark points={rotationPoints} cursor={cursor} />
      {rotationAt?.window !== null && rotationAt?.window !== undefined && rotationAt.window < ROTATION_WINDOW_MIN ? (
        <p className="kc-br-rot-short-tag">{t`这一分钟对照的是 ${rotationAt.window} 分钟前（开盘不满 1 小时，拿当天最早一份比）`}</p>
      ) : null}
      <p className="kc-br-rot-note">{t`前 10 名与 1 小时前前 10 名不重合的比例，越高换得越凶；虚段是开盘不满 1 小时`}</p>
    </div>
  )

  const rankSorts: (readonly [string, string])[] = [
    ['activity', t`活跃`],
    ['score', t`综合`],
    ['change', t`涨幅`],
    ['rankChange', t`切入`],
    ['flow', t`资金`],
  ]
  const list = (
    <div className="kc-br-rank">
      <Segmented
        size="sm"
        label={t`榜单排序`}
        value={rankSort}
        options={rankSorts}
        onValue={(value) => setRankSort(value as RankSort)}
      />
      {clipAt !== null && props.rank.length > 0 ? (
        <p className="kc-br-rank-note">{t`榜单是 ${clockOfMinute(lastM)} 的读数；看某一分钟的排序用十字线`}</p>
      ) : null}
      {props.rank.length === 0 ? (
        <p className="kc-an-table-reason">{props.rankReason ? <ReasonText reason={props.rankReason} /> : '—'}</p>
      ) : (
        <div className="kc-br-rank-scroll">
          <table>
            <thead>
              <tr>
                <th>{t`板块`}</th>
                <th>{t`涨跌`}</th>
                <th>{rankSort === 'activity' ? t`近30分` : rankSort === 'score' ? t`综合分` : t`净流入`}</th>
                <th
                  title={
                    rankWindow !== null && rankWindow < ROTATION_WINDOW_MIN
                      ? t`对照 ${rankWindow} 分钟前（开盘不满 1 小时）`
                      : t`对照 1 小时前`
                  }
                >
                  {rankWindow !== null && rankWindow < ROTATION_WINDOW_MIN ? t`名次↕ ${rankWindow}′` : t`名次↕`}
                </th>
              </tr>
            </thead>
            <tbody>
              {sortedRank.map((row) => {
                const name = plainText(row.name)
                const code = plainText(row.code)
                const line = lines.find((item) => item.code === code)
                const change = num(row.rankChange)
                const third =
                  rankSort === 'activity'
                    ? money(num(row.activity)).replace(/^\+/, '')
                    : rankSort === 'score'
                      ? (num(row.score)?.toFixed(0) ?? '—')
                      : money(num(row.netInflow))
                return (
                  <tr
                    key={code}
                    className={`${code === picked?.code ? 'is-picked' : ''}${line && line.code === highlight ? ' is-hot' : ''}`}
                    onPointerEnter={() => setHoverCode(line?.code ?? null)}
                    onPointerLeave={() => setHoverCode(null)}
                    onClick={() => props.onPick?.(name)}
                  >
                    <td className="kc-br-rank-name" title={name}>
                      <i
                        style={{ background: line ? colorOf(line) : 'transparent' }}
                        className={line ? '' : 'is-off'}
                      />
                      {name}
                    </td>
                    <td className={(num(row.changePercent) ?? 0) >= 0 ? 'is-up' : 'is-down'}>
                      {pct(num(row.changePercent))}
                    </td>
                    <td>{third}</td>
                    <td className={change === null || change === 0 ? '' : change > 0 ? 'is-up' : 'is-down'}>
                      {change === null ? '—' : change > 0 ? `▲${change}` : change < 0 ? `▼${-change}` : '0'}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )

  return (
    <div
      ref={rootRef}
      className={`kc-br${wide ? ' is-wide' : ''}`}
      style={wide && !(empty && props.rank.length === 0) ? { gridTemplateColumns: `1fr ${RIGHT_COLUMN}px` } : undefined}
    >
      {toolbar}
      <div className="kc-br-main">
        <div
          ref={chartRef}
          className={`kc-br-chart${bandsView && !empty ? ' is-bands' : ''}`}
          aria-busy={props.pending || undefined}
        >
          {empty ? (
            <p className="kc-br-empty">
              {props.pending ? (
                t`正在读取`
              ) : props.linesReason ? (
                <ReasonText reason={props.linesReason} />
              ) : (
                t`这一天没有板块盘中快照`
              )}
            </p>
          ) : bandsView ? (
            <BoardBandsView
              lines={lines}
              metric={metric}
              height={wide ? chart.height - BANDS_CHROME : null}
              cursor={cursor}
              until={clipAt ?? lastM}
              lastM={lastM}
              onCursor={(next) => {
                // 重放中只认重放的游标；停下之后指针一进来就接管，移开回到最新。
                if (playing) return
                setPinned(false)
                setCursor(next)
              }}
              show={(value) => show(value, metric)}
              {...(props.onPick ? { onPick: props.onPick } : {})}
            />
          ) : (
            svg
          )}
          {!empty && !bandsView && tooltip}
        </div>
        {props.incomplete ? (
          <p className="kc-br-incomplete">{t`有缺的分钟（照实断开，不补）：${props.incomplete}`}</p>
        ) : null}
      </div>
      {empty && props.rank.length === 0 ? null : (
        <div className="kc-br-side">
          {rotationChart}
          {list}
        </div>
      )}
    </div>
  )
}

/** 切换走势小图：0–1，同主图的横轴；对照窗口不满 60 分钟的那段画虚线。 */
function RotationSpark({ points, cursor }: { points: readonly RotationPoint[]; cursor: number | null }) {
  const [ref, size] = useSize<HTMLDivElement>()
  const w = size.width
  const h = 44
  const x = (m: number) => (w * m) / 240
  const y = (v: number) => h - 2 - (h - 4) * v
  const valid = points.filter((point) => point.value !== null)
  // 虚段（对照不满 60 分钟）与实段在交界处共用一点，接得上。
  const split = valid.findIndex((point) => (point.window ?? 0) >= ROTATION_WINDOW_MIN)
  const short = split === -1 ? valid : valid.slice(0, split + 1)
  const full = split === -1 ? [] : valid.slice(split)
  const path = (list: typeof valid) => list.map((point) => `${x(point.m)},${y(point.value!)}`).join(' ')
  return (
    <div ref={ref} className="kc-br-rot-chart">
      {w > 0 && (
        <svg width={w} height={h} aria-hidden="true">
          <line className="kc-br-grid-line" x1={0} x2={w} y1={y(0.5)} y2={y(0.5)} />
          <text className="kc-br-rot-axis" x={w} y={9} textAnchor="end">
            100%
          </text>
          <text className="kc-br-rot-axis" x={w} y={h - 3} textAnchor="end">
            0
          </text>
          {short.length > 1 && <polyline className="kc-br-rot-short" points={path(short)} />}
          {full.length > 1 && <polyline className="kc-br-rot-full" points={path(full)} />}
          {cursor !== null && <line className="kc-br-cursor" x1={x(cursor)} x2={x(cursor)} y1={0} y2={h} />}
        </svg>
      )}
    </div>
  )
}
