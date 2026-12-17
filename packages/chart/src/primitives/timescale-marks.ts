// SPDX-License-Identifier: AGPL-3.0-only
import type { TimescaleMark } from '../model/types'
import { scaleFont } from '../render/canvas'
import { drawTip, tooltipText } from './hover-tip'
import type { ChartPrimitive, PrimitiveHost, PrimitiveScope } from './primitive'

// 内置可画层：时间轴标记（宿主经 chart.setTimescaleMarks 给整份，XartLab/KATANAview#2189 规格第 5 节）。
// 位置照 TradingView：财报画成 E 图标，「placed along the X-axis on the report date」（帮助页 43000629790，2026-11-27 读）；
// Charting Library 的时间轴标记是「figures above the time scale」，里面一个字符，悬停弹出纯文本说明（文档「Marks」，2026-11-27 读）。
// 所以画在主图最下面、时间轴正上方的一条带里，不挂在 K 线上下：不跟成交箭头、策略标记、序列标记（都挂在 K 线上下）抢地方，价格区保持干净。
// 带不画底色，压在成交量柱上面（TradingView 也没有底色）。实现自写，没有搬任何代码；写法（二分出可见那一段、只画那一段、
// 悬停牌画在 top 层、命中给 id）照 series-markers.ts。
// 一个标记是一个圆（或方块，留给公告）：直径 size，字写在里面；ring 在外面再描一圈 1px 的环（「不止一类」）；hollow 画空心（描边就是 color）。
// 颜色是调用方给的 CSS 颜色字符串：画布读不了 CSS 变量，取哪个设计 token 由宿主解析好再传。
// 同一个交易日有几个标记、归到哪一根、条数怎么写，都是宿主算好的：这里只画。

export const TIMESCALE_MARK_PREFIX = 'mark:time:'
/**
 * 带高 18px：现有序列标记的形状基数 8px 乘 2，再加上下各 1px（primitives/series-markers.ts 的 BASE）；带高也是标记最大外径（直径 16 + 环 2）。
 * 自定取值，TradingView 没有公开这个数。
 */
export const TIMESCALE_BAND = 18
/** 数字的字号：9px 是圆里能读清一位到两位数的最小号（规格第 5 节「大小」）。 */
const DIGIT_FONT = 9
/**
 * 直径的下限：只是防呆（宿主给的直径在 10 到 16 之间，规格第 5 节；10 是 9px 数字加边的最小可读尺寸）。再小连一个点也看不清，
 * 6 取带高 18px 的三分之一，是自定的、没有实测，标「待定」（#2436），宿主给不出这么小的数，改它不影响现在的画法。
 */
const MIN_SIZE = 6
const MAX_SIZE = TIMESCALE_BAND - 2
/** 命中往外放的像素：同序列标记（primitives/series-markers.ts 的 SLOP，取 3px），两种标记点起来手感一样；没有另外实测，待定（#2436）。 */
const SLOP = 3

type Placed = { mark: TimescaleMark; index: number; box: { left: number; top: number; right: number; bottom: number } }

/** 开盘时间不晚于 time 的最后一根的序号；比第一根还早是 -1。 */
function barOf(bars: PrimitiveScope['bars'], time: number): number {
  let low = 0
  let high = bars.length - 1
  let found = -1
  while (low <= high) {
    const mid = (low + high) >> 1
    if (bars[mid].time <= time) {
      found = mid
      low = mid + 1
    } else high = mid - 1
  }
  return found
}

const clean = (marks: readonly TimescaleMark[]): TimescaleMark[] =>
  marks.filter((mark) => Number.isFinite(mark.time) && mark.id !== '' && Number.isFinite(mark.size))

/** 第一个时间不早于 time 的标记序号（marks 已按时间排好）。 */
function lowerBound(list: readonly TimescaleMark[], time: number): number {
  let low = 0
  let high = list.length
  while (low < high) {
    const mid = (low + high) >> 1
    if (list[mid].time < time) low = mid + 1
    else high = mid
  }
  return low
}

const same = (a: TimescaleMark, b: TimescaleMark) =>
  a.id === b.id &&
  a.time === b.time &&
  a.color === b.color &&
  a.shape === b.shape &&
  a.size === b.size &&
  a.text === b.text &&
  a.ring === b.ring &&
  a.ringColor === b.ringColor &&
  a.hollow === b.hollow &&
  (a.tooltip === b.tooltip || sameTip(a.tooltip, b.tooltip))

/** 两份说明一样不一样：带颜色的说明每次是新数组，逐段比（不然每次 set 都当变了、白重画）。 */
function sameTip(a: TimescaleMark['tooltip'], b: TimescaleMark['tooltip']): boolean {
  if (typeof a === 'string' || typeof b === 'string') return a === b
  if (a.length !== b.length) return false
  return a.every((line, row) => {
    const other = b[row]
    if (typeof line === 'string' || typeof other === 'string') return line === other
    return (
      line.length === other.length &&
      line.every(
        (run, k) => run.text === other[k].text && run.color === other[k].color && run.tabular === other[k].tabular,
      )
    )
  })
}

export function timescaleMarksPrimitive() {
  let marks: TimescaleMark[] = []
  let placed: Placed[] = []
  let bars: PrimitiveScope['bars'] = []
  let hovered: string | null = null
  let host: PrimitiveHost | null = null

  function paint(scope: PrimitiveScope) {
    const { ctx, dpr, options } = scope
    placed = []
    if (marks.length === 0 || scope.bars.length === 0) return
    bars = scope.bars
    ctx.font = scaleFont(options.font.replace(/(\d+(?:\.\d+)?)px/, `${DIGIT_FONT}px`), dpr)
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    // 可见那一段：开盘时间在「可见头一根的前一根」之后、「可见末根的后两根」之前的标记。
    const first = scope.bars[Math.min(scope.bars.length - 1, Math.max(0, scope.visible.from - 1))]
    const after = scope.bars[scope.visible.to + 2]
    const start = lowerBound(marks, first.time)
    const end = after === undefined ? marks.length : lowerBound(marks, after.time)
    const cy = scope.height - TIMESCALE_BAND / 2
    for (let at = start; at < end; at++) {
      const mark = marks[at]
      const index = barOf(scope.bars, mark.time)
      if (index < 0 || index < scope.visible.from - 1 || index > scope.visible.to + 1) continue
      const size = Math.min(MAX_SIZE, Math.max(MIN_SIZE, mark.size))
      const half = size / 2
      const cx = scope.x(index)
      const x = cx * dpr
      const y = cy * dpr
      const r = half * dpr
      const path = (radius: number) => {
        ctx.beginPath()
        if (mark.shape === 'square') ctx.rect(x - radius, y - radius, radius * 2, radius * 2)
        else ctx.arc(x, y, radius, 0, Math.PI * 2)
      }
      if (mark.hollow) {
        // 空心：描边就是 color，里面不填。线宽 1px，描在直径的里侧。
        path(r - dpr / 2)
        ctx.strokeStyle = mark.color
        ctx.lineWidth = dpr
        ctx.stroke()
      } else {
        path(r)
        ctx.fillStyle = mark.color
        ctx.fill()
        if (mark.ring) {
          // 外面再描一圈 1px 的环：占 r 到 r + 1，外径 size + 2 不超过带高。
          path(r + dpr / 2)
          ctx.strokeStyle = mark.ringColor ?? mark.color
          ctx.lineWidth = dpr
          ctx.stroke()
        }
      }
      if (mark.text) {
        // 填实心的圆里字用图的背景色（对 series-1…7 这组颜料色都读得清），空心的用描边色。
        ctx.fillStyle = mark.hollow ? mark.color : options.colors.background
        ctx.fillText(mark.text, x, y + dpr * 0.5)
      }
      const reach = half + (mark.ring && !mark.hollow ? 1 : 0)
      placed.push({ mark, index, box: { left: cx - reach, right: cx + reach, top: cy - reach, bottom: cy + reach } })
    }
  }

  const primitive: ChartPrimitive = {
    draw: paint,
    hitTest(x, y) {
      for (let k = placed.length - 1; k >= 0; k--) {
        const { box, mark } = placed[k]
        if (x >= box.left - SLOP && x <= box.right + SLOP && y >= box.top - SLOP && y <= box.bottom + SLOP)
          return { id: `${TIMESCALE_MARK_PREFIX}${mark.id}`, cursor: 'pointer' }
      }
      return null
    },
    describeHit(id) {
      if (!id.startsWith(TIMESCALE_MARK_PREFIX)) return null
      const mark = marks.find((one) => `${TIMESCALE_MARK_PREFIX}${one.id}` === id)
      if (!mark) return null
      const index = barOf(bars, mark.time)
      // 没有价：标记挂在时间轴上，不代表一个价位。
      return { tooltip: tooltipText(mark.tooltip), value: null, time: index >= 0 ? bars[index].time : null }
    },
    hoverChanged(id) {
      const next = id?.startsWith(TIMESCALE_MARK_PREFIX) ? id : null
      if (next === hovered) return
      hovered = next
      host?.requestUpdate()
    },
    attached(next) {
      host = next
    },
    detached() {
      host = null
    },
  }
  /** 悬停说明牌：画在 top 层，不被别的可画层盖住。只有字和字色（TradingView 的时间轴标记说明也不支持 HTML）：涨跌数字按宿主给的颜色上色。 */
  const tip: ChartPrimitive = {
    layer: 'top',
    draw(scope) {
      const item =
        hovered === null ? undefined : placed.find((one) => `${TIMESCALE_MARK_PREFIX}${one.mark.id}` === hovered)
      if (item && tooltipText(item.mark.tooltip)) drawTip(scope, item.box, item.mark.tooltip)
    },
  }
  return {
    primitive,
    tip,
    /** 整份替换；内容没变就不重画。 */
    set(next: readonly TimescaleMark[]) {
      const sorted = [...clean(next)].sort((a, b) => a.time - b.time)
      if (sorted.length === marks.length && sorted.every((item, k) => same(item, marks[k]))) return
      marks = sorted
      host?.requestUpdate()
    },
  }
}
