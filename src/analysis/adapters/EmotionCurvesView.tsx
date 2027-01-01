// SPDX-License-Identifier: AGPL-3.0-only
import { Button, Skeleton } from '@katana-ui/react'
import { useLingui } from '@lingui/react/macro'
import {
  useId,
  Fragment,
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from 'react'
import type { Problem } from '../../i18n/problem'
import type { MembersState } from './EmotionMembers'
import { Tooltip } from '../../ui/Tooltip'
import { MultiSelect } from '../../ui/MultiSelect'
import { ReasonText } from '../../ui/ReasonText'
import { Segmented } from '../../ui/Segmented'
import { niceTicks } from '../board-rotation-model'
import {
  canExpand,
  CURVES,
  KIND_COLUMN,
  MAX_INDEXES,
  panesOf,
  rangeOf,
  runsOf,
  type Candle,
  type CurveKey,
  type CurveUnit,
  type Day,
  type MemberKind,
} from '../emotion-curves-model'
import { formatValue } from '../format'
import { EmotionMembers } from './EmotionMembers'
import { useContentWidth } from './use-size'
import '../../styles/emotion-curves.css'

// 「情绪走势」件（#2703，复盘吧 Z49 / Z99「情绪数据」）：上面按单位分栏画选中的曲线（板数一栏、家数一栏、比例一栏，各自的纵轴），
// 下面最多叠 3 个指数的日 K（各一栏、各自的纵轴，跟曲线共用横轴，一眼对得上哪天情绪崩、指数怎么走）；十字线跨所有栏读出那一天。
// 再下面是逐日明细表，大面、大肉、压力高度三格能点开，就地展开那天是哪几只票（名字点了联动品种）。
// 比复盘吧多的：各栏纵轴独立（家数与板数不挤一条轴）、缺档的日子断线并标出来、K 线与曲线同轴对齐、点数看票。
// 颜色：赚钱效应（最新高度、大肉）用涨色、亏钱效应（压力高度、大面）用跌色，跟「红涨绿跌」设置走；别的曲线用 --series-*。
// 手写 SVG：仓库里没有「多栏共横轴、折线叠日 K、断线」的现成图件（应搬到 KatanaUI，见 PR 正文）。不加装饰动效（高频刷新的数据面）。

/** 一栏多高（px）。依据: 推导——曲线栏放得下 4 个刻度（每格 ≥ 20px）加上下留白；K 线栏一半多，够看出趋势、不抢曲线。 */
const PANE_H = { curve: 112, index: 72 }
/** 看板里一栏最矮（px）：放得下两条刻度线和它们之间的起伏；再矮就少放几栏、往下滚。推导。 */
const PANE_MIN = 44
/** 栏之间的空（px）：放得下一行栏名（11px 字加上下留白），且跟上一栏底下的刻度字分得开，推导。 */
const GAP = 24
/** 笔记本屏上的格子矮（图不到 160px 高）：两栏都露全比刻度疏朗要紧，栏和栏空各收一点。推导：两栏 22 加两道 12 加日期 18 是 86，选了题材多一行说明时也放得下。 */
const SHORT = { room: 160, pane: 22, gap: 12 }
/** 左边纵轴刻度的宽、右边留白、底下日期行的高（px）：刻度 4 位数字的宽加 6px，推导。 */
const PAD = { left: 40, right: 10, bottom: 18 }
/** 少于这么多天时每天画点（点太密就成了粗线）。依据: 推导——每天 ≥ 6px 时点才分得开，600px 宽的格子约 90 天。 */
const DOTS_MAX_DAYS = 90
/**
 * 板数画成阶梯的最窄一天（px）：再窄阶梯的竖线挤成一片（90 天时像条形码），改画折线。
 * 依据: 推导——一格至少 14px 阶梯才读得出「每天一格」；30 天在 520px 的窄格里约 15px，仍是阶梯。
 */
const STEP_MIN_SLOT = 14
/** 贴着栏顶的刻度不写（会跟栏名挤在一行）：离栏顶不到这么多 px 的丢掉。依据: 推导——栏名的字 11px，基线在栏顶上方 4px，刻度字半高约 6px。 */
const TICK_CLEAR = 8

const COLOR: Partial<Record<CurveKey, string>> = {
  maxStreak: 'var(--pnl-up)',
  pressureHeight: 'var(--pnl-down)',
  bigGain: 'var(--pnl-up)',
  bigLoss: 'var(--pnl-down)',
}
// 别的曲线避开绿与玫红（--series-3、--series-7），免得跟涨跌色混。
const SERIES = ['var(--series-2)', 'var(--series-4)', 'var(--series-5)', 'var(--series-6)', 'var(--series-1)']
const colorOf = (key: CurveKey) => {
  const fixed = COLOR[key]
  if (fixed) return fixed
  const others = CURVES.filter((curve) => !COLOR[curve.key])
  return SERIES[others.findIndex((curve) => curve.key === key) % SERIES.length]!
}

export type IndexSeries = {
  symbol: string
  name: string
  /** 对到横轴每一天的日 K；还在取是 undefined。 */
  candles?: readonly (Candle | null)[]
  reason?: string | Problem | null
}

export type EmotionCurvesProps = {
  days: readonly Day[]
  reason?: string | Problem | null
  pending: boolean
  curves: readonly CurveKey[]
  onCurves?: (curves: CurveKey[]) => void
  window: string
  onWindow?: (window: string) => void
  indexOptions: readonly (readonly [string, string])[]
  indexes: readonly IndexSeries[]
  onIndexes?: (symbols: string[]) => void
  /** 展开的那一格：哪天、哪一类；没展开是 null。 */
  expanded: { date: string; kind: MemberKind } | null
  onExpand?: (target: { date: string; kind: MemberKind } | null) => void
  members: MembersState
  onLink?: (symbol: string) => void
}

/** 看板的一格里图能占多高：格子的高减去图上面那几行。不在看板里是 null（一栏固定高，往下滚）。 */
function useRoom(ref: RefObject<HTMLElement | null>, width: number): number | null {
  const [room, setRoom] = useState<number | null>(null)
  useLayoutEffect(() => {
    const box = ref.current
    const host = box?.closest<HTMLElement>('.is-desk .kc-board-tile-body')
    if (!box || !host || typeof ResizeObserver === 'undefined') return
    const measure = () => {
      const chart = box.querySelector('.kc-ec-chart')
      if (chart) setRoom(host.clientHeight - (chart.getBoundingClientRect().top - box.getBoundingClientRect().top))
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(host)
    observer.observe(box)
    return () => observer.disconnect()
  }, [ref, width])
  return room
}

const fmtCount = (value: number | null) => formatValue(value, 'number', { digits: 0, signed: false }).text
const fmtRatio = (value: number | null) => formatValue(value, 'percent', { digits: 1, signed: false }).text
const fmtSigned = (value: number | null) => formatValue(value, 'percent', { digits: 2, signed: true }).text
const fmtUnit = (unit: CurveUnit, value: number | null) => (unit === 'ratio' ? fmtRatio(value) : fmtCount(value))
const unitOf = (key: CurveKey): CurveUnit => CURVES.find((curve) => curve.key === key)!.unit
const tone = (value: number | null) => (value === null || value === 0 ? undefined : value > 0 ? 'up' : 'down')

export function EmotionCurvesView(props: EmotionCurvesProps) {
  const { t } = useLingui()
  const boxRef = useRef<HTMLDivElement>(null)
  const [box, setBox] = useState<HTMLDivElement | null>(null)
  const width = useContentWidth(box) ?? 0
  const attachBox = useCallback((node: HTMLDivElement | null) => {
    boxRef.current = node
    setBox(node)
  }, [])
  const room = useRoom(boxRef, width)
  const [hover, setHover] = useState<number | null>(null)
  // 主角：点哪个数，图上就是哪条亮着、带光柱；没点就是第一条。
  const [picked, setPicked] = useState<CurveKey | null>(null)
  const light = useId()
  const names: Record<CurveKey, string> = {
    maxStreak: t`最新高度`,
    pressureHeight: t`压力高度`,
    bigLoss: t`大面`,
    bigGain: t`大肉`,
    limitUp: t`涨停`,
    limitDown: t`跌停`,
    broken: t`炸板`,
    tier2Plus: t`连板家数`,
    newHigh100: t`百日新高`,
    sealRate: t`封板率`,
    promote1to2: t`一进二`,
    prevLimitUpRedRate: t`昨涨停翻红`,
    risingShare: t`上涨比例`,
  }
  const hints: Partial<Record<CurveKey, string>> = {
    maxStreak: t`今天连着涨停最多的那只，连了几天`,
    pressureHeight: t`今天亏得惨的票里，昨天连板最高的是几板`,
    bigLoss: t`当天从最高点跌下来，跌幅够一个涨跌停的有几只`,
    bigGain: t`当天从最低点拉上来，涨幅够一个涨跌停的有几只`,
  }
  const unitNames: Record<CurveUnit, string> = { tier: t`板数`, count: t`家数`, ratio: t`比例` }
  const kindNames: Record<MemberKind, string> = { bigLoss: t`大面`, bigGain: t`大肉`, pressure: t`压力高度` }
  const { days, curves } = props
  const panes = panesOf(curves)
  const lead = picked !== null && curves.includes(picked) ? picked : curves[0]
  const dates = days.map((day) => day.date)
  const count = days.length

  const plotW = Math.max(60, width - PAD.left - PAD.right)
  const slot = count > 0 ? plotW / count : plotW
  const xAt = (at: number) => PAD.left + slot * (at + 0.5)
  // 看板的格子有多高图就画多高：几栏平分；分下来太矮就只摆得下几栏算几栏，后面的往下滚。
  const short = room !== null && room < SHORT.room
  const gap = short ? SHORT.gap : GAP
  const paneMin = short ? SHORT.pane : PANE_MIN
  const paneH = (() => {
    if (room === null) return PANE_H.curve
    const fit = (shownPanes: number) => (room - PAD.bottom - gap * shownPanes) / shownPanes
    let n = Math.max(1, panes.length)
    while (n > 1 && fit(n) < paneMin) n -= 1
    return Math.round(Math.max(paneMin, fit(n)))
  })()
  const layout: { kind: 'curve' | 'index'; top: number; height: number; at: number }[] = []
  let cursorY = gap
  panes.forEach((_, at) => {
    layout.push({ kind: 'curve', top: cursorY, height: paneH, at })
    cursorY += paneH + gap
  })
  // 取到日 K 的指数才占一栏；还在取、取不到、这段时间没有日 K 的收成图下一行说明（#2708 评审：空栏浪费半屏）。
  const drawn = props.indexes.filter((series) => series.candles?.some((candle) => candle !== null) === true)
  const waiting = props.indexes.filter((series) => !drawn.includes(series))
  drawn.forEach((_, at) => {
    layout.push({ kind: 'index', top: cursorY, height: PANE_H.index, at })
    cursorY += PANE_H.index + gap
  })
  const chartH = cursorY - gap + PAD.bottom
  const shown = hover ?? (count > 0 ? count - 1 : null)

  const onMove = (event: ReactPointerEvent<SVGSVGElement>) => {
    const box = event.currentTarget.getBoundingClientRect()
    const px = event.clientX - box.left
    if (count === 0 || px < PAD.left || px > PAD.left + plotW) {
      setHover(null)
      return
    }
    setHover(Math.max(0, Math.min(count - 1, Math.floor((px - PAD.left) / slot))))
  }

  /** 日期轴：最多约每 70px 一个，首尾那天总写。 */
  const tickEvery = Math.max(1, Math.ceil(count / Math.max(2, Math.floor(plotW / 70))))
  const dateTicks = dates.flatMap((date, at) =>
    at % tickEvery === 0 || at === count - 1 ? [{ at, label: date.slice(5) }] : [],
  )
  // 末尾那个标签离前一个太近时丢前一个，免得叠在一起。
  if (dateTicks.length >= 2 && dateTicks.at(-1)!.at - dateTicks.at(-2)!.at < tickEvery * 0.6) dateTicks.splice(-2, 1)

  const gapDays = days.flatMap((day, at) => (curves.every((key) => day.values[key] === null) ? [at] : []))

  const curvePane = (pane: { unit: CurveUnit; keys: CurveKey[] }, top: number, height: number) => {
    const values = pane.keys.flatMap((key) => days.map((day) => day.values[key]))
    // 比例（封板率之类）常年在一段里打转，纵轴不从 0 起，看得出起伏；家数与板数从 0 起。
    const range = rangeOf(values, pane.unit !== 'ratio')
    const y = (value: number) => (range ? top + height - ((value - range[0]) / (range[1] - range[0])) * height : top)
    // 板数、家数只画整数刻度（半板、半家没有意义）。
    const ticks = range
      ? niceTicks(range, 3).filter(
          (tick) =>
            tick >= range[0] &&
            tick <= range[1] &&
            y(tick) >= top + TICK_CLEAR &&
            (pane.unit === 'ratio' || Number.isInteger(tick)),
        )
      : []
    return (
      <g key={pane.unit} className="kc-ec-pane" data-unit={pane.unit}>
        <text className="kc-ec-pane-name" x={PAD.left} y={top - 4}>
          {unitNames[pane.unit]}
        </text>
        {ticks.map((tick) => (
          <g key={tick}>
            <line className="kc-ec-grid" x1={PAD.left} x2={PAD.left + plotW} y1={y(tick)} y2={y(tick)} />
            <text className="kc-ec-tick" x={PAD.left - 6} y={y(tick)} dy="0.32em">
              {pane.unit === 'ratio' ? `${Math.round(tick * 100)}%` : String(tick)}
            </text>
          </g>
        ))}
        {range === null && (
          <text className="kc-ec-none" x={PAD.left + plotW / 2} y={top + height / 2}>
            {t`这段时间没有数`}
          </text>
        )}
        {range !== null &&
          pane.keys.map((key) => {
            const series = days.map((day) => day.values[key])
            const color = colorOf(key)
            const step = pane.unit === 'tier' && slot >= STEP_MIN_SLOT
            return (
              <g
                key={key}
                className="kc-ec-line"
                data-curve={key}
                data-dim={(picked !== null && key !== lead) || undefined}
                style={{ color }}
              >
                {key === lead && (
                  <g className="kc-ec-light" key={lead}>
                    <pattern id={light} width={4} height={3} patternUnits="userSpaceOnUse">
                      <rect width={4} height={2} style={{ fill: color }} />
                    </pattern>
                    {series.map(
                      (value, at) =>
                        value !== null && (
                          <rect
                            key={at}
                            x={xAt(at) - slot * 0.32}
                            y={y(value)}
                            width={slot * 0.64}
                            height={Math.max(0, top + height - y(value))}
                            fill={`url(#${light})`}
                          />
                        ),
                    )}
                  </g>
                )}
                {runsOf(series).map((run) => {
                  const points = step
                    ? run.flatMap(([at, value]) => [
                        [xAt(at) - slot / 2, y(value)],
                        [xAt(at) + slot / 2, y(value)],
                      ])
                    : run.length === 1
                      ? [
                          [xAt(run[0]![0]) - Math.min(3, slot / 2), y(run[0]![1])],
                          [xAt(run[0]![0]) + Math.min(3, slot / 2), y(run[0]![1])],
                        ]
                      : run.map(([at, value]) => [xAt(at), y(value)])
                  return (
                    <polyline
                      key={run[0]![0]}
                      points={points.map(([px, py]) => `${px!.toFixed(1)},${py!.toFixed(1)}`).join(' ')}
                    />
                  )
                })}
                {series.map((value, at) => {
                  if (value === null) return null
                  // 前后都缺数、孤零零的一天画个圆点，不然只剩一小截看不见；别的点在天数不多时才画。
                  const alone = (at === 0 || series[at - 1] === null) && (at === count - 1 || series[at + 1] === null)
                  if (!alone && (step || count > DOTS_MAX_DAYS)) return null
                  return <circle key={at} cx={xAt(at)} cy={y(value)} r={alone ? 2.5 : 1.75} />
                })}
                {shown !== null && series[shown] !== null && (
                  <circle className="kc-ec-focus" cx={xAt(shown)} cy={y(series[shown]!)} r={3.5} />
                )}
              </g>
            )
          })}
      </g>
    )
  }

  const indexPane = (series: IndexSeries, top: number, height: number) => {
    const candles = series.candles ?? []
    const known = candles.filter((candle): candle is Candle => candle !== null)
    const range = rangeOf(
      known.flatMap((candle) => [candle.low, candle.high]),
      false,
    )
    const y = (value: number) => (range ? top + height - ((value - range[0]) / (range[1] - range[0])) * height : top)
    const ticks = range
      ? niceTicks(range, 2).filter((tick) => tick >= range[0] && tick <= range[1] && y(tick) >= top + TICK_CLEAR)
      : []
    const body = Math.max(1, Math.min(9, slot * 0.64))
    const first = known[0]
    const last = known.at(-1)
    const change = first && last ? last.close / first.close - 1 : null
    return (
      <g key={series.symbol} className="kc-ec-pane" data-index={series.symbol}>
        <text className="kc-ec-pane-name" x={PAD.left} y={top - 4}>
          {series.name}
          {last && (
            <>
              <tspan className="kc-ec-pane-value" dx={6}>
                {formatValue(last.close, 'number', { digits: 2, signed: false }).text}
              </tspan>
              <tspan className="kc-ec-pane-value" data-tone={tone(change)} dx={6}>
                {t`区间 ${fmtSigned(change)}`}
              </tspan>
            </>
          )}
        </text>
        {ticks.map((tick) => (
          <g key={tick}>
            <line className="kc-ec-grid" x1={PAD.left} x2={PAD.left + plotW} y1={y(tick)} y2={y(tick)} />
            <text className="kc-ec-tick" x={PAD.left - 6} y={y(tick)} dy="0.32em">
              {tick >= 10_000 ? `${(tick / 1000).toFixed(0)}k` : String(Math.round(tick))}
            </text>
          </g>
        ))}
        {range !== null &&
          candles.map((candle, at) => {
            if (candle === null) return null
            const up = candle.close >= candle.open
            const bodyTop = y(Math.max(candle.open, candle.close))
            const bodyBottom = y(Math.min(candle.open, candle.close))
            return (
              <g key={at} className="kc-ec-candle" data-tone={up ? 'up' : 'down'}>
                <line x1={xAt(at)} x2={xAt(at)} y1={y(candle.high)} y2={y(candle.low)} />
                <rect x={xAt(at) - body / 2} y={bodyTop} width={body} height={Math.max(1, bodyBottom - bodyTop)} />
              </g>
            )
          })}
      </g>
    )
  }

  const hoverDay = shown === null ? null : days[shown]!
  const tipLeft = shown === null ? 0 : xAt(shown)
  const tipRight = shown !== null && tipLeft > PAD.left + plotW / 2

  const indexOptions = props.indexOptions
  const pickedIndexes = props.indexes.map((series) => series.symbol)
  const rowsNewestFirst = [...days].reverse()
  // 「缺什么」只在这段里有缺的日子时才出这一列，不然是一整列空白（#2708 评审）。
  const anyMissing = days.some((day) => day.missing !== null)
  const columns: CurveKey[] = [
    'maxStreak',
    'pressureHeight',
    'bigLoss',
    'bigGain',
    'limitUp',
    'limitDown',
    'broken',
    'sealRate',
    'tier2Plus',
    'risingShare',
    'newHigh100',
  ]
  const clickable: Partial<Record<CurveKey, MemberKind>> = {
    bigLoss: 'bigLoss',
    bigGain: 'bigGain',
    pressureHeight: 'pressure',
  }

  return (
    <div className="kc-ec" ref={attachBox}>
      <div className="kc-ec-bar">
        <MultiSelect
          label={t`曲线`}
          values={curves}
          options={CURVES.map((curve) => [curve.key, t`${names[curve.key]}（${unitNames[curve.unit]}）`] as const)}
          onValues={(values) => props.onCurves?.(values as CurveKey[])}
          empty={t`默认四条`}
          width={150}
        />
        <Segmented
          size="sm"
          label={t`区间`}
          value={props.window}
          options={[
            ['30', t`30 日`],
            ['90', t`90 日`],
            ['180', t`180 日`],
            ['400', t`全部`],
          ]}
          onValue={(value) => props.onWindow?.(value)}
        />
        <MultiSelect
          label={t`对照指数（最多 ${MAX_INDEXES} 个）`}
          values={pickedIndexes}
          options={indexOptions}
          onValues={(values) => props.onIndexes?.(values.slice(0, MAX_INDEXES))}
          empty={t`不叠指数`}
          width={140}
        />
      </div>

      <div className="kc-lr-tiers kc-ec-tiles" role="group" aria-label={t`曲线读数`}>
        {curves.map((key) => {
          const tile = (
            <Button
              key={key}
              variant="ghost"
              aria-pressed={picked === key}
              onClick={() => setPicked(picked === key ? null : key)}
            >
              <span>
                <i className="kc-ec-swatch" aria-hidden="true" style={{ color: colorOf(key) }} /> {names[key]}
              </span>
              <b>{fmtUnit(unitOf(key), hoverDay?.values[key] ?? null)}</b>
            </Button>
          )
          const hint = hints[key]
          return hint ? (
            <Tooltip key={key} label={hint}>
              {tile}
            </Tooltip>
          ) : (
            tile
          )
        })}
      </div>

      {props.reason ? (
        <p className="kc-ec-empty">
          <ReasonText reason={props.reason} />
        </p>
      ) : count === 0 ? (
        <p className="kc-ec-empty">
          {props.pending ? <Skeleton shape="inline" label={t`正在取情绪走势…`} /> : t`还没有存下来的交易日`}
        </p>
      ) : (
        <div className="kc-ec-chart">
          <svg
            width={width}
            height={chartH}
            role="img"
            aria-label={t`情绪曲线：${panes.map((pane) => pane.keys.map((key) => names[key]).join('、')).join('；')}`}
            onPointerMove={onMove}
            onPointerLeave={() => setHover(null)}
          >
            {gapDays.map((at) => (
              <rect
                key={`gap-${at}`}
                className="kc-ec-gap"
                x={xAt(at) - slot / 2}
                y={gap}
                width={slot}
                height={chartH - gap - PAD.bottom}
              />
            ))}
            {layout.map((item) =>
              item.kind === 'curve'
                ? curvePane(panes[item.at]!, item.top, item.height)
                : indexPane(drawn[item.at]!, item.top, item.height),
            )}
            {dateTicks.map((tick) => (
              <text
                key={tick.at}
                className="kc-ec-date"
                x={tick.at === 0 ? PAD.left : xAt(tick.at)}
                y={chartH - 4}
                textAnchor={tick.at === 0 ? 'start' : undefined}
              >
                {tick.label}
              </text>
            ))}
            {hover !== null && (
              <line className="kc-ec-cross" x1={xAt(hover)} x2={xAt(hover)} y1={gap} y2={chartH - PAD.bottom} />
            )}
          </svg>
          {hover !== null && hoverDay && (
            <div
              className="kc-ec-tip"
              style={tipRight ? { right: width - tipLeft + 12 } : { left: tipLeft + 12 }}
              role="status"
            >
              <strong>{hoverDay.date}</strong>
              {curves.map((key) => (
                <span key={key} style={{ color: colorOf(key) }}>
                  <i aria-hidden="true" />
                  {names[key]}
                  <b>{fmtUnit(unitOf(key), hoverDay.values[key])}</b>
                </span>
              ))}
              {drawn.map((series) => {
                const candle = series.candles?.[hover] ?? null
                const before =
                  [...(series.candles?.slice(0, hover) ?? [])].reverse().find((item) => item !== null) ?? null
                const change = candle && before ? candle.close / before.close - 1 : null
                return (
                  <span key={series.symbol}>
                    {series.name}
                    <b data-tone={tone(change)}>
                      {candle ? formatValue(candle.close, 'number', { digits: 2, signed: false }).text : '—'}
                      {change !== null && ` ${fmtSigned(change)}`}
                    </b>
                  </span>
                )
              })}
              {hoverDay.missing && <em>{hoverDay.missing}</em>}
            </div>
          )}
          {waiting.length > 0 && (
            <p className="kc-ec-note">
              {waiting.map((series) => (
                <span key={series.symbol} data-index={series.symbol}>
                  {t`${series.name}：`}
                  {series.reason ? (
                    <ReasonText reason={series.reason} />
                  ) : series.candles === undefined ? (
                    <Skeleton shape="inline" label={t`正在取日 K…`} />
                  ) : (
                    t`这段时间没有日 K`
                  )}
                </span>
              ))}
            </p>
          )}
        </div>
      )}

      {count > 0 && (
        <div className="kc-ec-table-wrap">
          <table className="kc-ec-table">
            <thead>
              <tr>
                <th scope="col">{t`日期`}</th>
                {columns.map((key) => (
                  <th key={key} scope="col" data-key={key}>
                    {names[key]}
                  </th>
                ))}
                {anyMissing && (
                  <th scope="col" className="is-missing">
                    {t`缺什么`}
                  </th>
                )}
              </tr>
            </thead>
            <tbody>
              {rowsNewestFirst.map((day) => {
                const open = props.expanded?.date === day.date ? props.expanded.kind : null
                return (
                  <Fragment key={day.date}>
                    <tr className={open ? 'is-open' : undefined}>
                      <th scope="row">{day.date}</th>
                      {columns.map((key) => {
                        const value = day.values[key]
                        const kind = clickable[key]
                        const text = fmtUnit(unitOf(key), value)
                        // 按清单空不空判（canExpand）：压力高度是 0 时，大面或跌停的清单可能不空。
                        const canOpen = kind !== undefined && canExpand(day, kind)
                        return (
                          <td key={key} data-key={key}>
                            {canOpen ? (
                              <button
                                type="button"
                                className="kc-ec-count"
                                aria-expanded={open === kind}
                                aria-label={t`${day.date} ${kindNames[kind]} ${text}：看是哪几只票`}
                                onClick={() => props.onExpand?.(open === kind ? null : { date: day.date, kind: kind })}
                              >
                                {text}
                              </button>
                            ) : (
                              text
                            )}
                          </td>
                        )
                      })}
                      {anyMissing && (
                        <td className="is-missing" title={day.missing ?? undefined}>
                          {day.missing ?? ''}
                        </td>
                      )}
                    </tr>
                    {open && (
                      <tr className="kc-ec-detail-row">
                        <td colSpan={columns.length + (anyMissing ? 2 : 1)}>
                          <EmotionMembers
                            date={day.date}
                            kind={open}
                            total={day.values[KIND_COLUMN[open]]}
                            members={props.members}
                            onLink={props.onLink}
                            onClose={() => props.onExpand?.(null)}
                          />
                        </td>
                      </tr>
                    )}
                  </Fragment>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}
