// SPDX-License-Identifier: AGPL-3.0-only
import type { Bar } from '../model/types'
import { drawTip } from './hover-tip'
import type { ChartPrimitive, PrimitiveHost, StudyShapeBox } from './primitive'

// 内置可画层：指标形状标注（StudyMarks.shapes，脚本的 marker 输出画成的那种）的悬停与命中。形状本身仍由 render/study-marks.ts 画；
// 这里在 normal 层拿到这一帧每个可见标注的外框（scope.studyShapes）给命中测试用，悬停时在 top 层画一块说明牌。
// 命中放在 normal 层、挂在成交箭头之前：同一处两者重叠时，后挂的成交箭头（用户自己的真单）先命中。
// 只有指标给了 id 的标注才命中；命中的 id 是 `mark:study:${指标 id}:${标注 id}`，光标变成手指。

export const STUDY_MARK_PREFIX = 'mark:study:'
const SLOP = 3

/** 两个可画层：[命中（normal）, 说明牌（top）]。 */
export function studyMarkHitsPrimitives(): ChartPrimitive[] {
  let boxes: readonly StudyShapeBox[] = []
  let bars: readonly Bar[] = []
  let hovered: string | null = null
  let host: PrimitiveHost | null = null
  const find = (id: string) => boxes.find((item) => `${STUDY_MARK_PREFIX}${item.id}` === id)
  const hits: ChartPrimitive = {
    draw(scope) {
      boxes = scope.studyShapes()
      bars = scope.bars
      if (hovered !== null && !find(hovered)) hovered = null
    },
    hitTest(x, y) {
      // 后画的在上面：从后往前找。
      for (let k = boxes.length - 1; k >= 0; k--) {
        const { box, id } = boxes[k]
        if (x >= box.left - SLOP && x <= box.right + SLOP && y >= box.top - SLOP && y <= box.bottom + SLOP)
          return { id: `${STUDY_MARK_PREFIX}${id}`, cursor: 'pointer' }
      }
      return null
    },
    describeHit(id) {
      if (!id.startsWith(STUDY_MARK_PREFIX)) return null
      const item = find(id)
      return item
        ? { tooltip: item.tooltip ?? null, value: item.value ?? null, time: bars[item.index]?.time ?? null }
        : null
    },
    hoverChanged(id) {
      const next = id?.startsWith(STUDY_MARK_PREFIX) ? id : null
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
  const tip: ChartPrimitive = {
    layer: 'top',
    draw(scope) {
      const item = hovered === null ? undefined : find(hovered)
      if (item?.tooltip) drawTip(scope, item.box, item.tooltip)
    },
  }
  return [hits, tip]
}
