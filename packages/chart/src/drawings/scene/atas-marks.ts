// SPDX-License-Identifier: AGPL-3.0-only
/*
 * ATAS 图上标记与高亮区的场景（#865）：圆点 / 菱形 / 方块、文字标签、左右价格签、横竖高亮带。
 * 几何在 kinds/atas-marks.ts，跟命中测试共用。
 */
import type { Pt } from '../shared'
import type { Coords } from '../coords'
import type { Drawing, DrawingStyle } from '../types'
import { applyOpacity, parseColor } from '../color'
import { MARK_R, highlightAnchors, highlightRect, markSide, markText, textMarkLayout } from '../kinds/atas-marks'
import type { Scene } from './types'

/** 高亮带：半透明的底加两条边线；选中时边线上有把手。 */
export function sceneHighlight(
  kind: 'highlight-y' | 'highlight-x',
  pts: Pt[],
  selected: boolean,
  w: number,
  h: number,
  s: DrawingStyle,
): Scene {
  const r = highlightRect(kind, pts, w, h)
  const fillOpacity = (100 - (s.transparency ?? 80)) / 100
  const edge = (a: Pt, b: Pt): Scene[number] => ({ t: 'line', a, b, stroke: s.color, strokeWidth: s.width })
  const out: Scene = [
    { t: 'rect', x: r.x, y: r.y, w: r.w, h: r.h, fill: s.color, fillOpacity },
    kind === 'highlight-y'
      ? edge({ x: r.x, y: r.y }, { x: r.x + r.w, y: r.y })
      : edge({ x: r.x, y: r.y }, { x: r.x, y: r.y + r.h }),
    kind === 'highlight-y'
      ? edge({ x: r.x, y: r.y + r.h }, { x: r.x + r.w, y: r.y + r.h })
      : edge({ x: r.x + r.w, y: r.y }, { x: r.x + r.w, y: r.y + r.h }),
  ]
  if (selected) out.push({ t: 'anchors', pts: highlightAnchors(kind, pts, w, h) })
  return out
}

/** 圆点、菱形、方块：以落点为中心的实心形状。 */
export function sceneShapeMark(
  kind: 'marker-dot' | 'marker-diamond' | 'marker-square',
  pts: Pt[],
  selected: boolean,
  s: DrawingStyle,
): Scene {
  const c = pts[0]
  const r = MARK_R
  const out: Scene = []
  if (kind === 'marker-dot') out.push({ t: 'circle', cx: c.x, cy: c.y, r, fill: s.color })
  else if (kind === 'marker-diamond')
    out.push({
      t: 'polygon',
      pts: [
        { x: c.x, y: c.y - r - 1 },
        { x: c.x + r + 1, y: c.y },
        { x: c.x, y: c.y + r + 1 },
        { x: c.x - r - 1, y: c.y },
      ],
      fill: s.color,
    })
  else out.push({ t: 'rect', x: c.x - r, y: c.y - r, w: 2 * r, h: 2 * r, fill: s.color })
  if (selected) out.push({ t: 'anchors', pts: [c] })
  return out
}

/** 文字签：标签写文字，价格签写落点的价格；字用白色（或设置的字色），底用标记色。 */
export function sceneTextMark(d: Drawing, pts: Pt[], selected: boolean, s: DrawingStyle, coords: Coords | null): Scene {
  const c = pts[0]
  const fs = s.fontSize ?? 12
  const text = markText(d, coords)
  const layout = textMarkLayout(text, c, fs, markSide(d.kind))
  const fill = applyOpacity(parseColor(s.backgroundColor ?? s.color).hex, 100 - (s.transparency ?? 0))
  const stroke = s.borderColor ?? s.color
  const out: Scene = [
    layout.path
      ? { t: 'path', d: layout.path, transform: layout.transform, fill, stroke, strokeWidth: 1, join: 'round' }
      : { t: 'polygon', pts: layout.outline, fill, stroke, strokeWidth: 1, join: 'round' },
    {
      t: 'text',
      x: layout.textX,
      y: layout.textY,
      text,
      size: fs,
      weight: 'bold',
      anchor: 'middle',
      baseline: 'central',
      fill: s.textColor ?? '#ffffff',
      pre: true,
    },
  ]
  if (selected) out.push({ t: 'anchors', pts: [c] })
  return out
}
