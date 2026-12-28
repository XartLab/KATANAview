// SPDX-License-Identifier: AGPL-3.0-only
import { scaleFont, withAlpha } from '../render/canvas'
import type { ChartPrimitive, PrimitiveHost, PrimitiveScope } from './primitive'

// 可画层：事件旗（XartLab/KATANAview#2423）。分时上某一分钟发生的事（板块异动、新闻）立一面旗，旗在图的上方、用虚线连到那一根的价上；
// 经 chart.attachPrimitive 挂上（primitive 画旗，tip 在 top 层画展开的列表，两个都要挂）。
// 照 TradingView 在图上标事件的做法（同 series-markers.ts：命中给 id、说明画在 top 层）；已有的序列标记只有形状加短字、时间轴标记只有圆点
// 加不能点的说明牌，做不到「旗上写名字、展开后逐条点」，所以另起一个，写法照它们。
// 同一根几条叠成一面（写第一条加「+N」，悬停展开全部、逐条可点）；相邻的旗按画出来的实际宽度避让，换一道；道用完了叠进左边最近的旗。
// 不丢事件、不静默截断：展开的列表一条不少，各写自己的时刻。
// 颜色是调用方给的 CSS 颜色字符串（画布读不了 CSS 变量）。

export type EventFlagItem = {
  id: string
  /** 所在那根的 Bar.time（不晚于它的最后一根）。 */
  time: number
  /** 虚线连到的价；null 连到窗格底。 */
  price: number | null
  label: string
  /** 第二段字（如领涨股）。 */
  detail?: string
  /** 时刻的写法（展开列表里每条自己写）。 */
  at?: string
  color: string
}

export const EVENT_FLAG_PREFIX = 'mark:flag:'
export const EVENT_FLAG_ROW_PREFIX = 'mark:flag-row:'
/** 点到的是哪一条：旗头是这面旗的第一条，列表行是那一行；别的命中是 null。 */
export function eventFlagTarget(hit: string | null): string | null {
  if (hit?.startsWith(EVENT_FLAG_ROW_PREFIX)) return hit.slice(EVENT_FLAG_ROW_PREFIX.length)
  if (hit?.startsWith(EVENT_FLAG_PREFIX)) return hit.slice(EVENT_FLAG_PREFIX.length)
  return null
}

/** 道数与道高：三道叠在图上方，再多就叠进最近的旗。 */
export const EVENT_FLAG_LANES = 3
const LANE = 18
const HEIGHT = 16
const PAD = 4
/** 同一道里两面旗至少隔开几个像素。 */
const SPACE = 2
/** 旗最宽多少 CSS 像素，超出的字截成省略号（展开列表里看全）。待定（需实测），测量票 #2431。 */
const MAX_WIDTH = 120

type Box = { left: number; top: number; right: number; bottom: number }
type Flag = { index: number; lane: number; x: number; end: boolean; width: number; items: EventFlagItem[] }
type Placed = Flag & { box: Box }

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

const headerText = (items: readonly EventFlagItem[]): string =>
  [items[0].label, items.length > 1 ? `+${items.length - 1}` : '', items[0].detail ?? ''].filter(Boolean).join(' ')

const rowText = (item: EventFlagItem): string => [item.at, item.label, item.detail].filter(Boolean).join(' ')

function fit(ctx: CanvasRenderingContext2D, text: string, max: number): string {
  if (ctx.measureText(text).width <= max) return text
  let cut = text.length - 1
  while (cut > 0 && ctx.measureText(`${text.slice(0, cut)}…`).width > max) cut--
  return `${text.slice(0, cut)}…`
}

const inside = (box: Box, x: number, y: number) => x >= box.left && x <= box.right && y >= box.top && y <= box.bottom

export function eventFlagsPrimitive() {
  let items: EventFlagItem[] = []
  let placed: Placed[] = []
  let rows: { id: string; box: Box }[] = []
  let listBox: Box | null = null
  let hovered: string | null = null
  let host: PrimitiveHost | null = null

  function layout(scope: PrimitiveScope): Flag[] {
    const { ctx, dpr } = scope
    const flags: Flag[] = []
    const edges = Array.from({ length: EVENT_FLAG_LANES }, () => Number.NEGATIVE_INFINITY)
    for (const item of items) {
      const index = barOf(scope.bars, item.time)
      if (index < 0 || index < scope.visible.from || index > scope.visible.to) continue
      const last = flags.at(-1)
      if (last && last.index === index) {
        last.items.push(item)
        continue
      }
      const x = scope.x(index)
      // 「+9」预留给后来叠进来的条数。
      const width = Math.min(MAX_WIDTH, ctx.measureText(`${headerText([item])} +9`).width / dpr + PAD * 2)
      const end = x + width > scope.width
      const left = end ? x - width : x
      const lane = edges.findIndex((edge) => left >= edge)
      if (lane < 0 && last) {
        last.items.push(item)
        continue
      }
      edges[Math.max(0, lane)] = left + width + SPACE
      flags.push({ index, lane: Math.max(0, lane), x, end, width, items: [item] })
    }
    return flags
  }

  function panel(scope: PrimitiveScope, box: Box, color: string) {
    const { ctx, dpr, options } = scope
    ctx.beginPath()
    ctx.roundRect(box.left * dpr, box.top * dpr, (box.right - box.left) * dpr, (box.bottom - box.top) * dpr, 3 * dpr)
    ctx.fillStyle = withAlpha(options.colors.background, 0.96)
    ctx.fill()
    ctx.strokeStyle = color
    ctx.lineWidth = dpr
    ctx.stroke()
  }

  function write(scope: PrimitiveScope, text: string, box: Box, color: string) {
    const { ctx, dpr } = scope
    ctx.fillStyle = color
    ctx.textAlign = 'left'
    ctx.textBaseline = 'middle'
    ctx.fillText(
      fit(ctx, text, (box.right - box.left - PAD * 2) * dpr),
      (box.left + PAD) * dpr,
      ((box.top + box.bottom) / 2) * dpr,
    )
  }

  function paint(scope: PrimitiveScope) {
    const { ctx, dpr, options } = scope
    placed = []
    if (items.length === 0 || scope.bars.length === 0) return
    ctx.save()
    ctx.font = scaleFont(options.font, dpr)
    const flags = layout(scope)
    for (const flag of flags) {
      const left = flag.end ? flag.x - flag.width : flag.x
      const top = flag.lane * LANE
      const box = { left, top, right: left + flag.width, bottom: top + HEIGHT }
      placed.push({ ...flag, box })
    }
    // 虚线先画：别的旗压在上面。
    ctx.setLineDash([3 * dpr, 3 * dpr])
    for (const flag of placed) {
      const price = flag.items[0].price
      ctx.strokeStyle = flag.items[0].color
      ctx.lineWidth = dpr
      ctx.beginPath()
      ctx.moveTo(flag.x * dpr, flag.box.bottom * dpr)
      ctx.lineTo(flag.x * dpr, (price === null ? scope.height : scope.y(price)) * dpr)
      ctx.stroke()
    }
    ctx.setLineDash([])
    for (const flag of placed) {
      panel(scope, flag.box, flag.items[0].color)
      write(scope, headerText(flag.items), flag.box, flag.items[0].color)
    }
    ctx.restore()
  }

  const openFlag = () => {
    const id = eventFlagTarget(hovered)
    return id === null ? undefined : placed.find((flag) => flag.items.some((item) => item.id === id))
  }

  function paintList(scope: PrimitiveScope) {
    const { ctx, dpr, options } = scope
    rows = []
    listBox = null
    const flag = openFlag()
    if (!flag) return
    ctx.save()
    ctx.font = scaleFont(options.font, dpr)
    // 窗格装不下就分列，一条不截掉。
    const top = flag.box.bottom
    const perColumn = Math.max(1, Math.floor((scope.height - top) / LANE))
    const columns = Math.ceil(flag.items.length / perColumn)
    const column = Math.max(
      flag.width,
      ...flag.items.map((item) => ctx.measureText(rowText(item)).width / dpr + PAD * 2),
    )
    const width = column * columns
    const left = Math.max(0, Math.min(flag.box.left, scope.width - width))
    const height = Math.min(flag.items.length, perColumn) * LANE
    listBox = { left, top, right: left + width, bottom: top + height }
    panel(scope, listBox, flag.items[0].color)
    flag.items.forEach((item, i) => {
      const x = left + Math.floor(i / perColumn) * column
      const y = top + (i % perColumn) * LANE
      const box = { left: x, top: y, right: x + column, bottom: y + LANE }
      rows.push({ id: item.id, box })
      write(scope, rowText(item), box, item.color)
    })
    ctx.restore()
  }

  const primitive: ChartPrimitive = {
    draw: paint,
    autoscaleMargins: () => (items.length ? { above: EVENT_FLAG_LANES * LANE + SPACE, below: 0 } : null),
    hitTest(x, y) {
      for (let k = placed.length - 1; k >= 0; k--) {
        if (inside(placed[k].box, x, y))
          return { id: `${EVENT_FLAG_PREFIX}${placed[k].items[0].id}`, cursor: 'pointer' }
      }
      return null
    },
    hoverChanged(id) {
      const next = eventFlagTarget(id) === null ? null : id
      if (next === hovered) return
      hovered = next
      if (next === null) {
        rows = []
        listBox = null
      }
      host?.requestUpdate()
    },
    attached(next) {
      host = next
    },
    detached() {
      host = null
    },
  }
  /** 展开的列表：画在 top 层，逐行可点。 */
  const tip: ChartPrimitive = {
    layer: 'top',
    draw: paintList,
    hitTest(x, y) {
      const row = rows.find((one) => inside(one.box, x, y))
      return row ? { id: `${EVENT_FLAG_ROW_PREFIX}${row.id}`, cursor: 'pointer' } : null
    },
    crosshairGaps: () => (listBox ? [listBox] : []),
  }
  return {
    primitive,
    tip,
    /** 整份替换。 */
    set(next: readonly EventFlagItem[]) {
      const sorted = next.filter((item) => Number.isFinite(item.time)).sort((a, b) => a.time - b.time)
      // 内容没变不动：宿主重渲染给同一份时，展开着的列表别收掉。
      if (JSON.stringify(sorted) === JSON.stringify(items)) return
      items = sorted
      hovered = null
      rows = []
      listBox = null
      host?.requestUpdate()
    },
  }
}
