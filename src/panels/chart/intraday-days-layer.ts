// SPDX-License-Identifier: AGPL-3.0-only
import type { ChartPrimitive, PrimitiveHost, PrimitiveScope } from '@katanaview/chart'
import { shortDay, type DaySummary, type IndexSpan } from './intraday-days'

// 分时多日拼接（K16，#2671）画在图上的东西，走可画层（图表的边界：往图上加东西只走可画层）：
// - 日分隔：每天第一根左边半格一条实线（比时段分隔线显眼：多日分时里它是主要的结构线），每格都画；
// - 午休接缝：同一天里 11:30 → 13:00 那一处一条很淡的点线（横轴按序号排，午休已经压掉了，只提示这里少了一段）；
// - 集合竞价底色：数据源出了集合竞价的柱才有（模拟 A 股只出收盘集合竞价那三分钟），每格都画一层很淡的底；
// - 日标签：主图顶上每天正中写「12-03 周三 +1.25%」，涨跌幅是那天最后一根对那天昨收，颜色照涨跌色；窄了整排统一退成只写日期、月-日，再窄隔几天写一个。
// 颜色都取图表选项里已经按主题解析好的（text、textMuted、up、down），不另读 CSS。

export type IntradayDaysState = {
  days: readonly DaySummary[]
  breaks: readonly number[]
  auctions: readonly IndexSpan[]
  /** 星期几的写法（周日起），由调用方按界面语言给。 */
  weekdays: readonly string[]
  /** 涨跌幅的写法（带正负号的百分数）。 */
  percent: (value: number) => string
}

const EMPTY: IntradayDaysState = { days: [], breaks: [], auctions: [], weekdays: [], percent: String }

/** 日标签离主图顶边的距离（CSS 像素），没有图例时用；有图例时排在图例下面（labelTop）。 */
const LABEL_TOP = 6
/** 标签那一行的高（CSS 像素），给底块用：11px 的字（图表选项 font）加上下行距。 */
const LABEL_HEIGHT = 13
/** 日期与涨跌幅之间的空（CSS 像素）；量整排宽度时用同宽的两个空格近似。 */
const LABEL_GAP = 6
const LABEL_GAP_TEXT = '  '
/** 标签两边至少留的空（CSS 像素），挤不下就收短。 */
const LABEL_PAD = 6

export type IntradayDaysLayer = {
  grid: ChartPrimitive
  labels: ChartPrimitive
  set(state: IntradayDaysState | null): void
}

export function intradayDaysLayer(): IntradayDaysLayer {
  let state = EMPTY
  const hosts = new Set<PrimitiveHost>()
  const track = (primitive: ChartPrimitive): ChartPrimitive => ({
    ...primitive,
    attached: (host) => void hosts.add(host),
    detached: () => hosts.clear(),
  })

  const grid = track({
    pane: 'all',
    layer: 'bottom',
    draw(scope) {
      if (state.days.length === 0) return
      const { ctx, dpr, height } = scope
      ctx.save()
      // 集合竞价：一层很淡的底，宽到柱的两边各半格。
      ctx.fillStyle = scope.options.colors.textMuted
      ctx.globalAlpha = 0.08
      for (const [from, to] of state.auctions) {
        if (to < scope.visible.from - 1 || from > scope.visible.to + 1) continue
        const left = Math.round(scope.x(from - 0.5) * dpr)
        const right = Math.round(scope.x(to + 0.5) * dpr)
        ctx.fillRect(left, 0, Math.max(1, right - left), height * dpr)
      }
      // 午休接缝：很淡的点线。
      ctx.globalAlpha = 0.28
      ctx.strokeStyle = scope.options.colors.textMuted
      ctx.lineWidth = 1
      ctx.setLineDash([1 * dpr, 3 * dpr])
      for (const index of state.breaks) column(scope, index - 0.5)
      // 日分隔：实线。
      ctx.setLineDash([])
      ctx.globalAlpha = 0.45
      for (const day of state.days.slice(1)) column(scope, day.first - 0.5)
      ctx.restore()
    },
  })

  // 标签画在上层：极值标注（最高、最低）可能落在同一排，标签带一块半透明底压在它上面，字不打架。
  const labels = track({
    layer: 'top',
    draw(scope) {
      if (state.days.length === 0) return
      const { ctx, dpr } = scope
      const { colors, font } = scope.options
      ctx.save()
      ctx.font = font
      ctx.textBaseline = 'top'
      // 各天一样宽（一天的柱数一样），按最窄的那天挑一种写法，整排统一：放得下「12-03 周三 +1.25%」就全写，
      // 再窄依次退成「12-03 周三」「12-03」，还放不下就隔几天写一个（从最后一天往前数，最新那天总有标签）。
      const items = state.days.map((day) => {
        const left = scope.x(day.first - 0.5)
        const right = scope.x(day.last + 0.5)
        const long = shortDay(day.date, state.weekdays)
        const change = day.change === null ? null : state.percent(day.change)
        return { day, left, right, long, short: day.date.slice(5), change }
      })
      const span = Math.min(...items.map((item) => item.right - item.left)) - 2 * LABEL_PAD
      const measure = (text: string) => ctx.measureText(text).width
      const widest = (text: (item: (typeof items)[number]) => string) =>
        Math.max(...items.map((item) => measure(text(item))))
      const mode =
        widest((item) => (item.change ? `${item.long}${LABEL_GAP_TEXT}${item.change}` : item.long)) <= span
          ? 'full'
          : widest((item) => item.long) <= span
            ? 'long'
            : 'short'
      const shortest = widest((item) => item.short)
      const stride =
        mode === 'short' && shortest > span ? Math.ceil((shortest + 2 * LABEL_PAD) / (span + 2 * LABEL_PAD)) : 1
      const top = labelTop(scope)
      items.forEach((item, index) => {
        if ((items.length - 1 - index) % stride !== 0) return
        const date = mode === 'short' ? item.short : item.long
        const dateWidth = measure(date)
        const change = mode === 'full' ? item.change : null
        const changeWidth = change ? measure(change) : 0
        const width = change ? dateWidth + LABEL_GAP + changeWidth : dateWidth
        // 那天正中落在图外（拖到一半）不画；落在图里的贴边时往里挪，不画半截字（最新那天贴着价格轴也写得全）。
        const center = (item.left + item.right) / 2
        if (center < 0 || center > scope.width) return
        const x = Math.round(Math.min(Math.max(center - width / 2, 4), scope.width - width - 4))
        ctx.fillStyle = colors.background
        ctx.globalAlpha = 0.82
        ctx.beginPath()
        ctx.roundRect((x - 4) * dpr, (top - 2) * dpr, (width + 8) * dpr, (LABEL_HEIGHT + 4) * dpr, 3 * dpr)
        ctx.fill()
        ctx.fillStyle = colors.text
        ctx.globalAlpha = 0.9
        ctx.fillText(date, x * dpr, top * dpr)
        if (change && item.day.change !== null) {
          ctx.fillStyle = item.day.change > 0 ? colors.up : item.day.change < 0 ? colors.down : colors.textMuted
          ctx.fillText(change, (x + dateWidth + LABEL_GAP) * dpr, top * dpr)
        }
      })
      ctx.restore()
    },
  })

  return {
    grid,
    labels,
    set(next) {
      state = next ?? EMPTY
      for (const host of hosts) host.requestUpdate()
    },
  }
}

/** 第 logical 根左边那条竖线（整像素对齐，1 设备像素宽）。 */
function column(scope: PrimitiveScope, logical: number) {
  const x = scope.x(logical)
  if (x < 0 || x > scope.width) return
  const at = Math.round(x * scope.dpr) + 0.5
  scope.ctx.beginPath()
  scope.ctx.moveTo(at, 0)
  scope.ctx.lineTo(at, scope.height * scope.dpr)
  scope.ctx.stroke()
}

/**
 * 标签的上沿：有图例时整排放在图例下面（各天的标签在同一条线上；右上角的状态牌也在这个高度之上，不会压字），没有图例时贴顶。
 */
function labelTop(scope: PrimitiveScope): number {
  return scope.legend ? Math.max(LABEL_TOP, scope.legend.bottom + 4) : LABEL_TOP
}
