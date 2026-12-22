// SPDX-License-Identifier: AGPL-3.0-only
import type { StudyReadout } from '@katanaview/chart'
import { t } from '@lingui/core/macro'
import type { Layer } from '../../kit/types'
import { layerTitle, layerValues } from './readout'

// 图上跟着光标的两样东西的取值与摆放（组件在 ChartHover.tsx）：
// - 悬停卡：照 OpenMarket 的 Hover card（2026-10-24 读自 https://openmarket.xyz/wrun/llms-full.txt 的「Hover cards」「Legend」两节）。
//   指针停在指标的线上或图例的指标行上，弹出一张卡：指标名，各条线在这一根上的名字与值；卡边用指着的那条线在这一根的颜色。
//   取舍：OpenMarket 没声明卡片内容时默认只写指着的那一条输出（它的 tooltip，或名字与值）；我们写整个指标的各条线、指着的那条加粗，
//   一眼对得上同一指标的其他线（布林带的上中下轨），也跟图例那一行一致。脚本自定义卡片内容（hover / hint / badges）还没有。
//   线怎么算「指着」照它写的：主图里线离光标 12px 以内，取最近的一条；指标自己的副图里不论远近，取离光标最近的一条（柱状图整列都算）。
// - 浮动数据窗：照 TradingView 的 Floating data window（2026-10-24 读自其博客「Floating data window under your cursor」）：
//   在图上按住左键出现在光标下方，内容是数据窗口的那一套；开关在光标菜单里（TradingView 的 Cursors 菜单）。

/** 主图里线离光标多近才算指着它（OpenMarket：12 像素）。 */
export const LINE_PIXELS = 12
/** 指针停多久才弹悬停卡（OpenMarket 写「停在」，具体多久「待核对」；取跟浏览器提示差不多的短停顿）。 */
export const REST_MS = 300
/** 左键按住多久算长按、出浮动数据窗（TradingView 写「按住」，具体多久「待核对」；短于它的是普通点击）。 */
export const HOLD_MS = 300

/** 一条线在光标那一根上的位置：y 是相对图表顶边的像素；pane 是线所在的窗格（主图是 'main'）。 */
export type LinePoint = { layer: string; key: string; pane: string; y: number }

/** 光标在 pane 窗格的 y 处指着哪条线；没有是 null。main 是主图窗格的 id。 */
export function nearestLine(
  points: readonly LinePoint[],
  pane: string | null,
  y: number,
  main = 'main',
): LinePoint | null {
  if (pane === null) return null
  let best: LinePoint | null = null
  let bestDistance = Infinity
  for (const point of points) {
    if (point.pane !== pane) continue
    const distance = Math.abs(point.y - y)
    if (pane === main && distance > LINE_PIXELS) continue
    if (distance < bestDistance) {
      best = point
      bestDistance = distance
    }
  }
  return best
}

export type HoverCardRow = { key: string; label: string; text: string; color: string; focus: boolean }

export type HoverCardModel = {
  title: string
  /** 卡边的颜色：指着的那条线在这一根的颜色（每根着色的线跟着根变）；没有值时 null。 */
  accent: string | null
  /** 没有值时写的原因（还不能算、已隐藏、「—」）；有值时 null。 */
  note: string | null
  rows: HoverCardRow[]
}

/** 一个指标图层的悬停卡：focus 是指着的那条线（null 时卡边取第一条线的颜色）。字与颜色都取自图例同一份读数（readout.ts）。 */
export function hoverCardModel(
  layer: Layer,
  readout: StudyReadout | undefined,
  live: boolean,
  focus: string | null,
): HoverCardModel {
  const shown = layerValues(layer, readout, live)
  const rows =
    shown.kind === 'values'
      ? shown.values.map((value) => ({
          key: value.key,
          label: value.title,
          text: value.text,
          color: value.color,
          focus: value.key === focus,
        }))
      : []
  return {
    title: layerTitle(layer),
    accent: (rows.find((row) => row.focus) ?? rows[0])?.color ?? null,
    note:
      shown.kind === 'note' ? shown.text : shown.kind === 'hidden' ? t`已隐藏` : shown.kind === 'empty' ? '—' : null,
    rows,
  }
}

export type Point = { x: number; y: number }
export type Size = { width: number; height: number }

/**
 * 跟着 anchor 摆一个 size 大的框：默认在右下（离 gap），右边放不下翻到左边，下面放不下翻到上面，最后夹在 bounds 里（坐标都相对 bounds 左上角）。
 */
export function placeNear(anchor: Point, size: Size, bounds: Size, gap: Point): { left: number; top: number } {
  let left = anchor.x + gap.x
  if (left + size.width > bounds.width) left = anchor.x - gap.x - size.width
  let top = anchor.y + gap.y
  if (top + size.height > bounds.height) top = anchor.y - gap.y - size.height
  return {
    left: Math.max(0, Math.min(left, bounds.width - size.width)),
    top: Math.max(0, Math.min(top, bounds.height - size.height)),
  }
}
