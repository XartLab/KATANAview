// SPDX-License-Identifier: AGPL-3.0-only
import { px, scaleFont, withAlpha, themeInk } from '../render/canvas'
import { headerFill, headerWidth, tableEdges } from '../render/study-table'
import type { StudyTable } from '../studies/types'
import type { ChartPrimitive, PrimitiveHost } from './primitive'

// 表格副图的行拖动排序（照 ATAS Cluster Statistics，2026-10-08 读自 ATAS 开源的 ClusterStatistic.cs 的 ProcessMouseDown / Move）：
// 在左边的行名上按住，拖过别的行就把这一行挪到那一行的位置（其余的依次让位），松手生效。引擎为每个能排序的表格挂一个，
// 只经可画层接口上图（命中测试、拖动、上层画拖动中的样子），松手时把新的先后交给 onReorder。
// 拖动中：被拖的那一行跟着指针走（限在这一格里），盖住底下那一行的数、描一道框；要落下的位置画一条线。

/** 把第 from 个挪到第 to 个的位置，其余的依次让位（照 ATAS 的 RenderOrder.UpdateOrder）。 */
export function moveRow<T>(rows: readonly T[], from: number, to: number): T[] {
  const next = [...rows]
  const [row] = next.splice(from, 1)
  next.splice(to, 0, row)
  return next
}

/** 选中框与落点线的粗细（CSS 像素）。 */
const LINE = 2

/** table：这一格现在的表格；null 是没有（隐藏了），undefined 是数据刚变、还没重算（沿用上一帧画着的）。 */
export function tableRowsPrimitive(
  pane: string,
  table: () => StudyTable | null | undefined,
  onReorder: (keys: string[]) => void,
): ChartPrimitive {
  let host: PrimitiveHost | null = null
  /** 上一帧画着的表格、量的行名列宽与行边（CSS 像素）：命中测试按画面上看到的来（数据刚变、指标还没重算时也能拖）。 */
  let shown: StudyTable | null = null
  let header = 0
  let edges: number[] = []
  let drag: { from: number; to: number; y: number } | null = null
  const rowAt = (y: number) => {
    let row = 0
    while (row < edges.length - 2 && y >= edges[row + 1]) row++
    return row
  }

  return {
    pane,
    layer: 'top',
    attached(next) {
      host = next
    },
    detached() {
      host = null
    },
    draw(scope) {
      const live = table()
      const current = live === undefined ? shown : live
      shown = current
      if (!current || current.rows.length === 0) {
        header = 0
        edges = []
        return
      }
      const { ctx, dpr, options } = scope
      const width = headerWidth(ctx, options.font, dpr, current.rows)
      header = width / dpr
      const device = tableEdges(px(scope.height, dpr), current.rows.length)
      edges = device.map((edge) => edge / dpr)
      if (!drag || drag.from >= current.rows.length) return
      const { colors } = options
      const right = Math.min(px(scope.width, dpr), px(scope.x(scope.bars.length - 1) + scope.barSpacing / 2, dpr))
      const line = Math.max(1, Math.round(LINE * dpr))
      // 落点：往下拖落在目标行的下沿，往上拖落在上沿。
      if (drag.to !== drag.from) {
        const at = drag.to > drag.from ? device[drag.to + 1] : device[drag.to]
        ctx.fillStyle = colors.line
        ctx.fillRect(0, Math.min(device[device.length - 1] - line, Math.max(0, at - line / 2)), right, line)
      }
      // 被拖的那一行跟着指针走：底下那一行的数先盖住（不然看着像是被拖那行的数），再画行名、描框。
      const height = device[drag.from + 1] - device[drag.from]
      const top = Math.round(Math.min(device[device.length - 1] - height, Math.max(0, drag.y * dpr - height / 2)))
      ctx.fillStyle = withAlpha(colors.background, 0.85)
      ctx.fillRect(0, top, right, height)
      ctx.fillStyle = headerFill(colors)
      ctx.fillRect(0, top, width, height)
      ctx.font = scaleFont(options.font, dpr)
      ctx.fillStyle = themeInk(colors, headerFill(colors))
      ctx.textAlign = 'left'
      ctx.textBaseline = 'middle'
      ctx.fillText(current.rows[drag.from].title, px(3, dpr), top + height / 2)
      ctx.strokeStyle = colors.line
      ctx.lineWidth = line
      ctx.strokeRect(line / 2, top + line / 2, right - line, height - line)
    },
    hitTest(x, y) {
      const current = shown
      if (!current?.order || current.rows.length < 2 || x > header || edges.length === 0) return null
      const from = rowAt(y)
      return {
        id: `table-rows:${pane}`,
        cursor: 'grab',
        drag: {
          move(_x, y) {
            drag = { from, to: rowAt(y), y }
            host?.requestUpdate()
          },
          end() {
            const moved = drag && drag.to !== drag.from ? drag : null
            drag = null
            if (moved)
              onReorder(
                moveRow(
                  current.rows.map((row) => row.key),
                  moved.from,
                  moved.to,
                ),
              )
            host?.requestUpdate()
          },
          cancel() {
            drag = null
            host?.requestUpdate()
          },
        },
      }
    },
  }
}
