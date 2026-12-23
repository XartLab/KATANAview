// SPDX-License-Identifier: AGPL-3.0-only
import type { Context2D } from '../kit/paint/paint-protocol'
import { formatTime } from '../../time/format'
import type { QuantityUnits } from '@katana-ui/react/quant/format'
import { BUCKETS, bucketLabel, formatChange, type DeltaRow } from './book-delta-model'

// 订单簿 Delta 的画法：Canvas2D。版式照 OpenMarket 演示视频（2026-10-08 逐帧量的；尺寸按我们的行高折算）：
// - #2983，2026-12-22 对照 OpenMarket 320px 宽 Delta：顶部 36px 写最新价（22px 带三角）与两行增减总量。
// - 单行 24px，当前价 32px，空档 10px。最左价格列定宽，右侧对半分，数字各自居中。新增向左、减少向右，柱头亮边 2px。
// - 买一那一行铺一层底色、上下各一条线；指针下的行、点开的行也铺底色。时段起点那本没覆盖到的价位（不知道变没变）价格写淡。
// - 点开的行下面插一块直方图，每格一根。下面写格初的时刻，最后一格写「现在」；
//   指针移到哪一格，那根柱旁边出一个带颜色的小牌子写数。
// 增减色来自设置，其余颜色跟随 KATANA 主题。

export const ROW_HEIGHT = 24
export const HEAD_HEIGHT = 36
// #2983，2026-12-22 核对 OpenMarket OrderbookDelta 画布与对应的列头、展开层 CSS。
export const CHART_HEIGHT = 200
const BEST_HEIGHT = 32
const GAP_HEIGHT = 10
/** 价格列宽（CSS 像素），列头的价格那一格也是这么宽。 */
export const PRICE_WIDTH = 62

const PAD = 10
const BAR_SPAN = 0.6
/** 直方图的柱占一格的一半宽（演示里量的）。 */
const CHART_BAR = 0.5
/**
 * 柱的不透明度：越长越实（演示里小柱明显暗）。最实也只到六成：我们的涨跌色比 OpenMarket 的青绿亮得多，铺满了白字看不清，
 * 六成时白字的对比度约 3.6:1。
 */
const MIN_ALPHA = 0.25
const MAX_ALPHA = 0.6
const barAlpha = (share: number) => MIN_ALPHA + (MAX_ALPHA - MIN_ALPHA) * share

export type BookDeltaPalette = {
  text: string
  price: string
  muted: string
  /** 不知道变没变的那些价位的价格。 */
  faint: string
  /** 买一那一行上下的线、直方图上下的线。 */
  edge: string
  /** 买一、指针下、点开的那一行的底色。 */
  row: string
  /** 最新价那一条的底色。 */
  head: string
  up: string
  down: string
  /** 写在实色小牌子上的字（深色，涨跌色上看得清）。 */
  contrast: string
}

/** 从元素上读主题色。 */
export function readBookDeltaPalette(element: Element, up: string, down: string): BookDeltaPalette {
  const style = getComputedStyle(element)
  const css = (name: string) => style.getPropertyValue(name).trim()
  return {
    text: css('--ink-100'),
    price: css('--ink-200'),
    muted: css('--ink-300'),
    faint: css('--ink-300'),
    edge: css('--ink-400'),
    row: css('--bg-300'),
    head: css('--bg-200'),
    up: up || css('--pnl-up'),
    down: down || css('--pnl-down'),
    contrast: css('--bg-000'),
  }
}

export type LadderLayout = {
  rows: { row: DeltaRow; y: number; height?: number; barShare?: number }[]
  /** 直方图那一块（在点开的那一行下面）；那一行不在画面里时是 null。 */
  chart: { y: number; index: number } | null
}

/** 变动档按实高排，5 分钟中间的空价位一次跳过，只为可见部分建行。 */
export function layoutChanges(
  rows: readonly DeltaRow[],
  selected: number | null,
  height: number,
  scroll: number | null,
  gaps: boolean,
  best: number | null,
) {
  const layout: LadderLayout = { rows: [], chart: null }
  let total = 0
  let center: number | null = null
  let expanded: number | null = null
  function gap(i: number) {
    if (!gaps || !i) return 0
    const previous = rows[i - 1].index
    const index = rows[i].index
    const large = best !== null && previous > best && index < best
    if (large) center = total + (previous - best - 1) * GAP_HEIGHT + BEST_HEIGHT / 2
    return (previous - index - 1) * GAP_HEIGHT + (large ? BEST_HEIGHT - GAP_HEIGHT : 0)
  }
  const positions = rows.map((row, i) => {
    total += gap(i)
    const top = total
    const size = row.best ? BEST_HEIGHT : ROW_HEIGHT
    if (row.best) center = top + size / 2
    total += size
    if (row.index === selected) {
      expanded = total
      total += CHART_HEIGHT
    }
    return { row, top, size }
  })
  const viewport = Math.max(0, height - HEAD_HEIGHT)
  const limit = Math.max(0, total - viewport)
  const offset = Math.max(
    0,
    Math.min(limit, scroll ?? (center === null ? limit / 2 : center + HEAD_HEIGHT - height / 2)),
  )
  if (expanded !== null) layout.chart = { index: selected!, y: HEAD_HEIGHT + expanded - offset }
  let previous: DeltaRow | null = null
  let lastBottom = HEAD_HEIGHT - offset
  for (const { row, top, size } of positions) {
    const y = HEAD_HEIGHT + top - offset
    if (gaps && previous && y > HEAD_HEIGHT && lastBottom < height) {
      const inGap = best !== null && best < previous.index && best > row.index
      const maxSkip = Math.max(0, Math.floor((HEAD_HEIGHT - lastBottom) / GAP_HEIGHT))
      const skip = inGap ? Math.max(0, maxSkip - Math.ceil(BEST_HEIGHT / GAP_HEIGHT)) : maxSkip
      const pastBest = inGap && previous.index - skip <= best
      let at = lastBottom + skip * GAP_HEIGHT + (pastBest ? BEST_HEIGHT - GAP_HEIGHT : 0)
      for (let index = previous.index - 1 - skip; index > row.index && at < height; index--) {
        const line = index === best ? BEST_HEIGHT : GAP_HEIGHT
        if (at + line > HEAD_HEIGHT)
          layout.rows.push({
            row: {
              index,
              price: (previous.price / previous.index) * index,
              value: null,
              known: false,
              best: index === best,
            },
            y: at,
            height: line,
          })
        at += line
      }
    }
    if (y >= height) break
    // 头部最后绘制，盖住滑出屏幕的部分，避免滚动刚过一像素就整行消失。
    if (y + size > HEAD_HEIGHT) layout.rows.push({ row, y, height: size })
    lastBottom = y + size + (selected === row.index ? CHART_HEIGHT : 0)
    previous = row
  }
  return { layout, offset, limit }
}

/** 从最新价那一条下面往下排行；点开的那一行下面插直方图，后面的行往下推。 */
export function layoutLadder(rows: readonly DeltaRow[], selected: number | null, height: number): LadderLayout {
  const out: LadderLayout['rows'] = []
  let chart: LadderLayout['chart'] = null
  let y = HEAD_HEIGHT
  for (const row of rows) {
    if (y >= height) break
    out.push({ row, y })
    y += ROW_HEIGHT
    if (row.index === selected) {
      chart = { y, index: row.index }
      y += CHART_HEIGHT
    }
  }
  return { rows: out, chart }
}

export type LadderHit = { type: 'row'; index: number } | { type: 'chart'; bucket: number } | null

/** 指针落在哪：某一行、直方图的某一格，或者都不是（最新价那一条、最后一行下面的空处）。 */
export function hitLadder(layout: LadderLayout, x: number, y: number, width: number, buckets = BUCKETS): LadderHit {
  if (y < HEAD_HEIGHT) return null
  const { chart } = layout
  if (chart && y >= chart.y && y < chart.y + CHART_HEIGHT) {
    return { type: 'chart', bucket: Math.min(buckets - 1, Math.max(0, Math.floor(x / (width / buckets)))) }
  }
  const hit = layout.rows.find((entry) => y >= entry.y && y < entry.y + (entry.height ?? ROW_HEIGHT))
  return hit ? { type: 'row', index: hit.row.index } : null
}

/** 最新价；direction 是跟上一笔比涨了（1）还是跌了（-1），flash 为 true 时铺涨跌色。 */
export type LastPrice = { price: number; direction: 1 | -1 | 0; flash: boolean }

export type BookDeltaDrawOptions = {
  width: number
  height: number
  palette: BookDeltaPalette
  font: string
  /** 价梯上价格的小数位（随档宽）。 */
  decimals: number
  /** 最新价的小数位（品种的价格精度）。 */
  lastDecimals: number
  units: QuantityUnits
  /** 直方图最后一格下面的字（「现在」）：Worker 里不翻译，主线程按界面语言给。 */
  nowLabel: string
  last: LastPrice | null
  totals?: { added: number; removed: number } | null
  peak?: number
  hover: { x: number; y: number } | null
  selected: number | null
  /** 点开那一行的直方图：每格的变化（按数量单位；不知道的格是 null，不画）与格初。 */
  chart: { values: readonly (number | null)[]; starts: readonly number[] } | null
}

/** 画一屏。坐标是 CSS 像素，调用方先按设备像素比缩放好。 */
export function drawBookDelta(g: Context2D, layout: LadderLayout, options: BookDeltaDrawOptions): void {
  const { width, height, palette, font, decimals, units, hover, selected } = options
  g.clearRect(0, 0, width, height)
  g.textBaseline = 'middle'
  const hit = hover ? hitLadder(layout, hover.x, hover.y, width, options.chart?.values.length) : null
  const axis = PRICE_WIDTH + (width - PRICE_WIDTH) / 2
  const half = Math.max(0, (width - PRICE_WIDTH) / 2 - PAD)
  let max = options.peak ?? 0
  for (const { row } of layout.rows) max = Math.max(max, Math.abs(row.value ?? 0))
  for (const { row, y, height: line = ROW_HEIGHT, barShare } of layout.rows) {
    const mid = y + line / 2
    if (line === GAP_HEIGHT) {
      text(g, '·', PAD, mid, 'left', palette.faint, withSize(font, 8))
      continue
    }
    if (row.best || row.index === selected || (hit?.type === 'row' && hit.index === row.index)) {
      g.fillStyle = palette.row
      g.fillRect(0, y, width, line)
    }
    if (row.best) {
      g.fillStyle = palette.edge
      g.fillRect(0, y, width, 1)
      g.fillRect(0, y + line - 1, width, 1)
    }
    text(
      g,
      row.price.toFixed(decimals),
      PAD,
      mid,
      'left',
      row.best ? palette.text : row.known ? palette.price : palette.faint,
      row.best ? `700 ${withSize(font, 16)}` : withSize(font, 14),
      PRICE_WIDTH,
    )
    if (row.value === null || max <= 0 || half <= 0) continue
    const share = barShare ?? Math.abs(row.value) / max
    const length = Math.max(1, share * half * (options.peak === undefined ? BAR_SPAN : 1))
    const up = row.value > 0
    // 数字与柱同色，填充层比亮边更暗，留出叠字的对比度。
    g.globalAlpha = 0.25
    g.fillStyle = up ? palette.up : palette.down
    g.fillRect(up ? axis - length : axis, y + 2, length, line - 4)
    g.globalAlpha = 1
    if (length >= 4) {
      g.globalAlpha = 0.85
      g.fillRect(up ? axis - length : axis + length - 2, y + 2, 2, line - 4)
      g.globalAlpha = 1
    }
    text(
      g,
      formatChange(row.value, units),
      up ? axis - half / 2 : axis + half / 2,
      mid,
      'center',
      up ? palette.up : palette.down,
      withSize(font, 13 + share * 2),
      half,
    )
  }
  if (layout.chart && options.chart)
    drawChart(g, layout.chart.y, options.chart, hit?.type === 'chart' ? hit.bucket : null, options)
  drawHead(g, options)
}

/** 参照页右侧金额压缩到两位小数。 */
function totalLabel(value: number, sign: string, units: QuantityUnits) {
  const currency = units === 'usd' ? '$' : ''
  const scale = value >= 1e9 ? 1e9 : value >= 1e6 ? 1e6 : value >= 1e3 ? 1e3 : 1
  const suffix = scale === 1e9 ? 'B' : scale === 1e6 ? 'M' : scale === 1e3 ? 'K' : ''
  const shown = value > 0 && value < 0.01 ? value.toPrecision(2) : (value / scale).toFixed(2)
  return sign + currency + shown + suffix
}

function drawHead(g: Context2D, { width, palette, font, lastDecimals, last, totals, units }: BookDeltaDrawOptions) {
  g.fillStyle = palette.head
  g.fillRect(0, 0, width, HEAD_HEIGHT)
  const big = `700 ${withSize(font, 22)}`
  const small = `400 ${withSize(font, 12)}`
  let right = width - PAD
  if (totals && width >= 300 && (totals.added || totals.removed)) {
    const added = totalLabel(totals.added, '+', units)
    const removed = totalLabel(totals.removed, '-', units)
    g.font = small
    const reserved = Math.max(g.measureText(added).width, g.measureText(removed).width)
    text(g, added, right, HEAD_HEIGHT / 4, 'right', palette.up, small)
    text(g, removed, right, (3 * HEAD_HEIGHT) / 4, 'right', palette.down, small)
    right -= reserved + PAD
  }
  if (!last) return
  const value = last.price.toFixed(lastDecimals)
  g.font = big
  const available = right - PAD - (last.direction === 0 ? 0 : 18)
  if (available <= 0) return
  const span = Math.min(available, g.measureText(value).width)
  const center = Math.min(width / 2, PAD + available - span / 2)
  const mid = HEAD_HEIGHT / 2
  const color = last.direction === 0 ? palette.text : last.direction > 0 ? palette.up : palette.down
  if (last.direction !== 0) {
    g.fillStyle = color
    if (last.flash) {
      g.globalAlpha = 0.1
      roundRect(g, center - span / 2 - 8, mid - 13, span + 16, 26, 4)
      g.globalAlpha = 1
    }
    const x = center + span / 2 + 4
    g.beginPath()
    if (last.direction > 0) {
      g.moveTo(x, mid + 6)
      g.lineTo(x + 14, mid + 6)
      g.lineTo(x + 7, mid - 7)
    } else {
      g.moveTo(x, mid - 6)
      g.lineTo(x + 14, mid - 6)
      g.lineTo(x + 7, mid + 7)
    }
    g.closePath()
    g.fill()
  }
  text(g, value, center, mid, 'center', color, big, available)
}

function drawChart(
  g: Context2D,
  y: number,
  chart: NonNullable<BookDeltaDrawOptions['chart']>,
  hovered: number | null,
  { width, palette, font, units, nowLabel }: BookDeltaDrawOptions,
) {
  g.fillStyle = palette.edge
  g.fillRect(0, y, width, 1)
  g.fillRect(0, y + CHART_HEIGHT - 1, width, 1)
  const top = y + 12
  const bottom = y + CHART_HEIGHT - 26
  const zero = (top + bottom) / 2
  const reach = (bottom - top) / 2
  const slot = width / chart.values.length
  const bar = slot * CHART_BAR
  let max = 0
  for (const value of chart.values) max = Math.max(max, Math.abs(value ?? 0))
  const small = withSize(font, 10)
  // 窄屏按量出的文字宽度留空，不减少数据柱。
  const seconds = chart.starts[1] - chart.starts[0] < 60_000
  g.font = small
  const labelWidth = g.measureText(seconds ? '00:00:00' : '00:00').width
  const nowWidth = g.measureText(nowLabel).width
  const lastCenter = Math.min(width - slot / 2, width - nowWidth / 2)
  let labelEnd = 0
  chart.values.forEach((value, i) => {
    const x = slot * i + (slot - bar) / 2
    if (value === null) {
      // 分段两端任一本缺失都不能写成零变化。
      text(g, '—', slot * (i + 0.5), zero, 'center', palette.muted, small)
    } else if (value && max > 0) {
      const share = Math.abs(value) / max
      const length = Math.max(1, share * reach)
      g.globalAlpha = barAlpha(share)
      g.fillStyle = value > 0 ? palette.up : palette.down
      g.fillRect(x, value > 0 ? zero - length : zero, bar, length)
      g.globalAlpha = 1
    }
    const last = i === chart.values.length - 1
    const center = last ? lastCenter : Math.max(slot * i + slot / 2, labelWidth / 2)
    if (!last && (center - labelWidth / 2 < labelEnd || center + labelWidth / 2 >= lastCenter - nowWidth / 2)) return
    labelEnd = center + labelWidth / 2
    text(
      g,
      seconds && !last ? formatTime(chart.starts[i]) : bucketLabel(chart.starts[i], last, nowLabel),
      center,
      y + CHART_HEIGHT - 12,
      'center',
      palette.muted,
      small,
    )
  })
  if (hovered === null || max <= 0) return
  const value = chart.values[hovered]
  if (!value) return
  // 小牌子放柱的右边，放不下才放左边：右边是更晚的格，挡住了也不要紧（演示里也是右边）。
  const label = formatChange(value, units)
  g.font = font
  const boxWidth = g.measureText(label).width + 12
  const boxHeight = 18
  const x = slot * hovered + (slot - bar) / 2
  const end =
    value > 0
      ? zero - Math.max(1, (Math.abs(value) / max) * reach)
      : zero + Math.max(1, (Math.abs(value) / max) * reach)
  const left = x + bar + 6 + boxWidth <= width - 4 ? x + bar + 6 : x - 6 - boxWidth
  const boxTop = Math.min(bottom - boxHeight, Math.max(top - 6, end - boxHeight / 2))
  g.fillStyle = value > 0 ? palette.up : palette.down
  roundRect(g, left, boxTop, boxWidth, boxHeight, 4)
  text(g, label, left + boxWidth / 2, boxTop + boxHeight / 2, 'center', palette.contrast, `600 ${font}`)
}

function roundRect(g: Context2D, x: number, y: number, width: number, height: number, radius: number) {
  g.beginPath()
  g.roundRect(x, y, width, height, radius)
  g.fill()
}

function text(
  g: Context2D,
  value: string,
  x: number,
  y: number,
  align: CanvasTextAlign,
  color: string,
  font: string,
  maxWidth?: number,
) {
  g.font = font
  g.textAlign = align
  g.fillStyle = color
  if (maxWidth === undefined) g.fillText(value, x, y)
  else g.fillText(value, x, y, maxWidth)
}

/** "12px Inter" → 换成 size 像素。 */
const withSize = (font: string, size: number) => font.replace(/\d+(?:\.\d+)?px/, `${size}px`)
