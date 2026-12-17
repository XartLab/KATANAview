// SPDX-License-Identifier: AGPL-3.0-only
import type { TimescaleGroupStyle, TimescaleMark, Tooltip } from '../model/types'
import { scaleFont } from '../render/canvas'
import { drawTip, tooltipText } from './hover-tip'
import { clusterMarks, type MarkCluster } from './mark-clusters'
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
// 挤不下时（K 线密、图窄）：宿主给了 TimescaleGroupStyle，相邻的按像素间距并成一簇（mark-clusters.ts），画一个写合计的胶囊气泡；
// 分簇看的是这一帧的柱距，所以平移不变、放大或图变宽自己拆开。画出来的东西互不重叠，命中再按「离指针最近」挑，悬停牌永远对着指针下那一个。

export const TIMESCALE_MARK_PREFIX = 'mark:time:'
/** 一簇的命中前缀：后面是成员的 id，用 GROUP_SEP 隔开（timescaleGroupIds 拆）。 */
export const TIMESCALE_GROUP_PREFIX = 'mark:time-group:'
/** 簇里成员 id 的分隔：ASCII 单元分隔符，正经的 id 里不会有（有的丢掉，见 clean）。 */
const GROUP_SEP = '\u001f'
/** 一簇的命中 id 拆回成员的 id（按时间升序）；不是簇的命中是 null。 */
export function timescaleGroupIds(hit: string | null): string[] | null {
  return hit?.startsWith(TIMESCALE_GROUP_PREFIX) ? hit.slice(TIMESCALE_GROUP_PREFIX.length).split(GROUP_SEP) : null
}
/** 簇的合计到了这个数写「99+」：同宿主给单个标记写的上限（气泡里放三位数就太宽）。 */
const GROUP_CAP = 100
/** 一叠的「背后那一张」往右错开 2px、往上 1px，看得出是叠着的：气泡最高 16px（MAX_SIZE），连背后那张 17px，不出 18px 的带。 */
const STACK = 2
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

type Box = { left: number; top: number; right: number; bottom: number }
/** 这一帧画出来的一项：单个标记（members 只有一个）或一簇。 */
type Placed = { id: string; members: TimescaleMark[]; group: boolean; index: number; cx: number; box: Box }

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
  marks.filter(
    (mark) =>
      Number.isFinite(mark.time) && mark.id !== '' && !mark.id.includes(GROUP_SEP) && Number.isFinite(mark.size),
  )

const sameGroup = (a: TimescaleGroupStyle | null, b: TimescaleGroupStyle | null) =>
  a === b ||
  (a !== null &&
    b !== null &&
    a.color === b.color &&
    a.textColor === b.textColor &&
    a.edge === b.edge &&
    a.size === b.size &&
    a.font === b.font &&
    a.pad === b.pad &&
    a.air === b.air)

const groupText = (members: readonly TimescaleMark[]): string => {
  const sum = members.reduce((total, mark) => total + (Number.isFinite(mark.count) ? mark.count! : 1), 0)
  return sum >= GROUP_CAP ? '99+' : String(sum)
}

/** 气泡里合计的宽（设备像素）：每个数字按 0–9 里最宽的那个算（等宽数字），别的字（「+」）照原宽。 */
function textWidth(ctx: CanvasRenderingContext2D, text: string): number {
  const cell = Math.max(...'0123456789'.split('').map((digit) => ctx.measureText(digit).width))
  let width = 0
  for (const char of text) width += /\d/.test(char) ? cell : ctx.measureText(char).width
  return width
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
  a.count === b.count &&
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
  let group: TimescaleGroupStyle | null = null
  let placed: Placed[] = []
  let bars: PrimitiveScope['bars'] = []
  let hovered: string | null = null
  let host: PrimitiveHost | null = null
  // 每个标记落在哪一根：标记或 K 线（数组、根数、首末时间）变了才重算。
  let lanes: { marks: TimescaleMark[]; bars: PrimitiveScope['bars']; key: string; list: Lane[] } | null = null
  // 分簇：落位、柱距、间距都没变就复用（平移只改 x 的起点，不改分簇）。
  let clusters: { lanes: Lane[]; spacing: number; gap: number; list: MarkCluster[] } | null = null

  type Lane = { mark: TimescaleMark; index: number }
  function lanesOf(list: PrimitiveScope['bars']): Lane[] {
    const key = `${list.length}|${list[0]?.time}|${list.at(-1)?.time}`
    if (lanes && lanes.marks === marks && lanes.bars === list && lanes.key === key) return lanes.list
    const out: Lane[] = []
    for (const mark of marks) {
      const index = barOf(list, mark.time)
      if (index >= 0) out.push({ mark, index })
    }
    lanes = { marks, bars: list, key, list: out }
    return out
  }

  function clustersOf(list: Lane[], spacing: number, gap: number): MarkCluster[] {
    if (clusters && clusters.lanes === list && clusters.spacing === spacing && clusters.gap === gap)
      return clusters.list
    const next = clusterMarks(
      list.map((lane) => lane.index * spacing),
      gap,
    )
    clusters = { lanes: list, spacing, gap, list: next }
    return next
  }

  function drawMark(scope: PrimitiveScope, mark: TimescaleMark, index: number, cy: number) {
    const { ctx, dpr, options } = scope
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
    placed.push({
      id: `${TIMESCALE_MARK_PREFIX}${mark.id}`,
      members: [mark],
      group: false,
      index,
      cx,
      box: { left: cx - reach, right: cx + reach, top: cy - reach, bottom: cy + reach },
    })
  }

  /**
   * 一簇：胶囊气泡写合计，背后往右上错开 STACK 描一道边（一叠），气泡外面再描 1px 的图背景色，跟背后的量柱、那道边分开。
   * 宽按等宽数字量（textWidth）：合计从 11 变 18，气泡不跟着字形宽窄变。
   */
  function drawGroup(scope: PrimitiveScope, style: TimescaleGroupStyle, members: Lane[], cx: number, cy: number) {
    const { ctx, dpr, options } = scope
    const text = groupText(members.map((lane) => lane.mark))
    const height = Math.min(Math.max(MIN_SIZE, style.size), MAX_SIZE)
    const width = Math.max(height, textWidth(ctx, text) / dpr + style.pad * 2)
    const left = cx - width / 2
    const top = cy - height / 2
    const radius = height / 2
    ctx.beginPath()
    ctx.roundRect(
      (left + STACK) * dpr + dpr / 2,
      (top - 1) * dpr + dpr / 2,
      width * dpr - dpr,
      height * dpr - dpr,
      radius * dpr,
    )
    ctx.strokeStyle = style.edge
    ctx.lineWidth = dpr
    ctx.stroke()
    ctx.beginPath()
    ctx.roundRect(left * dpr, top * dpr, width * dpr, height * dpr, radius * dpr)
    // 外圈 1px 的背景色描在胶囊外沿上（线宽 2px，里面那一半随后被填色盖住）。
    ctx.strokeStyle = options.colors.background
    ctx.lineWidth = dpr * 2
    ctx.stroke()
    ctx.fillStyle = style.color
    ctx.fill()
    ctx.fillStyle = style.textColor
    ctx.fillText(text, cx * dpr, (top + height / 2) * dpr + dpr * 0.5)
    const ids = members.map((lane) => lane.mark.id)
    placed.push({
      id: `${TIMESCALE_GROUP_PREFIX}${ids.join(GROUP_SEP)}`,
      members: members.map((lane) => lane.mark),
      group: true,
      index: members[0].index,
      cx,
      box: { left, right: left + width + STACK, top: top - 1, bottom: top + height },
    })
  }

  function paint(scope: PrimitiveScope) {
    const { ctx, dpr, options } = scope
    placed = []
    if (marks.length === 0 || scope.bars.length === 0) return
    bars = scope.bars
    const font = (px: number) => scaleFont(options.font.replace(/(\d+(?:\.\d+)?)px/, `${px}px`), dpr)
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    const cy = scope.height - TIMESCALE_BAND / 2
    const list = lanesOf(scope.bars)
    const from = scope.visible.from - 1
    const to = scope.visible.to + 1
    const style = group
    if (style === null) {
      ctx.font = font(DIGIT_FONT)
      for (const lane of list) if (lane.index >= from && lane.index <= to) drawMark(scope, lane.mark, lane.index, cy)
      return
    }
    // 两个中心至少隔多远才不叠：最宽的一项（单个标记连环 MAX_SIZE + 2，或写「99+」的气泡连背后那张、外圈两边各 1px）再加 air。
    ctx.font = font(style.font)
    const widest = Math.max(MAX_SIZE + 2, Math.max(style.size, textWidth(ctx, '99+') / dpr + style.pad * 2) + STACK + 2)
    const gap = widest + style.air
    for (const cluster of clustersOf(list, scope.barSpacing, gap)) {
      const first = list[cluster.start]
      const last = list[cluster.end]
      if (last.index < from || first.index > to) continue
      if (cluster.start === cluster.end) {
        ctx.font = font(DIGIT_FONT)
        drawMark(scope, first.mark, first.index, cy)
      } else {
        ctx.font = font(style.font)
        drawGroup(
          scope,
          style,
          list.slice(cluster.start, cluster.end + 1),
          (scope.x(first.index) + scope.x(last.index)) / 2,
          cy,
        )
      }
    }
  }

  const tooltipOf = (item: Pick<Placed, 'members' | 'group'>): Tooltip =>
    item.group ? (group?.tooltip(item.members) ?? '') : item.members[0].tooltip

  const primitive: ChartPrimitive = {
    draw: paint,
    hitTest(x, y) {
      // 外框往外放 SLOP 后可能跟邻居的重一点：取中心离指针最近的那个，悬停牌与点击都对着指针下面那一个。
      let best: Placed | null = null
      for (const item of placed) {
        const { box } = item
        if (x < box.left - SLOP || x > box.right + SLOP || y < box.top - SLOP || y > box.bottom + SLOP) continue
        if (best === null || Math.abs(item.cx - x) < Math.abs(best.cx - x)) best = item
      }
      return best ? { id: best.id, cursor: 'pointer' } : null
    },
    describeHit(id) {
      let members: TimescaleMark[]
      let isGroup = false
      const ids = timescaleGroupIds(id)
      if (ids) {
        members = ids.map((one) => marks.find((mark) => mark.id === one)).filter((mark) => mark !== undefined)
        if (members.length !== ids.length || members.length === 0) return null
        isGroup = true
      } else if (id.startsWith(TIMESCALE_MARK_PREFIX)) {
        const mark = marks.find((one) => `${TIMESCALE_MARK_PREFIX}${one.id}` === id)
        if (!mark) return null
        members = [mark]
      } else return null
      const index = barOf(bars, members[0].time)
      // 没有价：标记挂在时间轴上，不代表一个价位。
      return {
        tooltip: tooltipText(tooltipOf({ members, group: isGroup })),
        value: null,
        time: index >= 0 ? bars[index].time : null,
      }
    },
    hoverChanged(id) {
      const next = id?.startsWith(TIMESCALE_MARK_PREFIX) || id?.startsWith(TIMESCALE_GROUP_PREFIX) ? id : null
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
      const item = hovered === null ? undefined : placed.find((one) => one.id === hovered)
      if (!item) return
      const text = tooltipOf(item)
      if (tooltipText(text)) drawTip(scope, item.box, text)
    },
  }
  return {
    primitive,
    tip,
    /** 整份替换；内容与并簇的样子都没变就不重画（说明牌是悬停时现取的，换了取法不用重画）。 */
    set(next: readonly TimescaleMark[], nextGroup: TimescaleGroupStyle | null = null) {
      const sorted = [...clean(next)].sort((a, b) => a.time - b.time)
      const changedGroup = !sameGroup(group, nextGroup)
      group = nextGroup
      if (!changedGroup && sorted.length === marks.length && sorted.every((item, k) => same(item, marks[k]))) return
      marks = sorted
      host?.requestUpdate()
    },
  }
}
