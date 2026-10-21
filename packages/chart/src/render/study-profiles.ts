// SPDX-License-Identifier: AGPL-3.0-only
import type { StudyMarks } from '../studies/types'
import { px, type Ctx } from './canvas'
import type { Frame } from './frame'

// 成交量分布（marks.profiles，照 TradingView 的成交量分布）：画在成交量与 K 线下面，K 线始终看得见。
// - 框：从 from 那根的左沿到 to 那根的右沿（null 到图的左边、右边）；跟看得见的那段没有交集的不画。
// - 每行从框的锚点那边往里依次画几段，最长的那行占框宽的 width；行的上下边按价格轴，行高超过 4px 时行间留 1px 缝（跟足迹一样）。
//   价值区里的行用 areaColors。
// - POC、价值区上下沿的线画在那一行的中线，横贯框；extend 的一直画到图的右边。线宽按 CSS 像素。

export function drawProfiles(
  ctx: Ctx,
  frame: Frame,
  list: readonly StudyMarks[],
  extent: { from: number; to: number },
) {
  const { dpr, paneWidth } = frame.layout
  const { time, price } = frame
  const half = time.barSpacing / 2
  const y = (value: number) => price.yOf(value) * dpr
  for (const marks of list) {
    for (const profile of marks.profiles ?? []) {
      if (
        (profile.to !== null && profile.to < extent.from - 1) ||
        (profile.from !== null && profile.from > extent.to + 1)
      )
        continue
      const left = profile.from === null ? 0 : time.xOf(profile.from) - half
      const right = profile.to === null ? paneWidth : time.xOf(profile.to) + half
      const span = (right - left) * profile.width
      let max = 0
      for (const row of profile.rows)
        max = Math.max(
          max,
          row.values.reduce((sum, value) => sum + value, 0),
        )
      const area = profile.valueArea
      const center = (start: number) => y(start + (profile.step - profile.tick) / 2)
      if (max > 0) {
        for (const row of profile.rows) {
          const a = y(row.price - profile.tick / 2)
          const b = y(row.price + profile.step - profile.tick / 2)
          const top = Math.round(Math.min(a, b))
          const raw = Math.round(Math.max(a, b)) - top
          const height = Math.max(1, raw - (raw > 4 * dpr ? Math.round(dpr) : 0))
          const colors = area && row.price >= area.low && row.price <= area.high ? profile.areaColors : profile.colors
          let offset = 0
          row.values.forEach((value, k) => {
            const length = (value / max) * span
            if (length <= 0) return
            const from = profile.placement === 'right' ? right - offset - length : left + offset
            const x0 = px(from, dpr)
            ctx.fillStyle = colors[k] ?? colors[0]
            ctx.fillRect(x0, top, Math.max(1, px(from + length, dpr) - x0), height)
            offset += length
          })
        }
      }
      const line = (at: number, color: string, width: number, extend: boolean) => {
        const thick = Math.max(1, Math.round(width * dpr))
        const x0 = px(Math.max(0, left), dpr)
        ctx.fillStyle = color
        ctx.fillRect(
          x0,
          Math.round(center(at) - thick / 2),
          Math.max(1, px(extend ? paneWidth : Math.min(right, paneWidth), dpr) - x0),
          thick,
        )
      }
      if (area?.color) {
        line(area.high, area.color, 1, area.extendHigh)
        line(area.low, area.color, 1, area.extendLow)
      }
      if (profile.poc) line(profile.poc.price, profile.poc.color, profile.poc.width, profile.poc.extend)
    }
  }
}
