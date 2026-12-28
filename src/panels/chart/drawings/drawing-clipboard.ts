// SPDX-License-Identifier: AGPL-3.0-only AND MIT
// 照 opentrader（Copyright (c) 2026 OpenTrader contributors，MIT，全文见 THIRD_PARTY_NOTICES.md）
// src/window/drawings/clipboard.ts 与 drawing-store.ts 的 cloneDrawingsForSymbol 改写，取自 28b5ede（2026-10-22）。
// 照抄的：剪贴板只放一份（再复制就换掉）、复制一组选中的全部；粘贴出来的是没有 id 的新图形，数据坐标不变（所以跨品种粘贴也落在同样的
// 时间和价格上）、不带锁定、隐藏、按周期显示、所属窗格；克隆把价格抬高 0.5%，让它和原来的错开。
// 改动：1. 去掉 Solid 的信号与系统剪贴板（OpenTrader 靠它区分「刚复制的是绘图还是别处的图片」，我们不从系统剪贴板粘图片），剪贴板放内存里；
// 2. 克隆的价格不取整到两位小数（OpenTrader 的 toFixed(2) 在低价币上会取成原价）；锚定在窗格上的绘图（文字、图钉、表格）往下错开 2% 窗格高；
// 3. 克隆也不带锁定与隐藏（锁定的克隆拖不动，隐藏的克隆看不见也选不中）；4. 没有 OpenTrader 的「复制指标 / 比较品种」，那是另一张票。

import type { Drawing, NewDrawing } from '@katanaview/chart'

/** 克隆把每个点的价格抬高的比例（OpenTrader 的 1.005）。 */
export const CLONE_PRICE_STEP = 1.005
/** 锚定在窗格上的绘图克隆时往下错开的窗格高度比例。 */
const CLONE_ANCHOR_STEP = 0.02

/** 复制的那些绘图（复制多选就是一组）；null 是还没复制过。 */
let clip: Drawing[] | null = null

export const hasClipboardDrawing = (): boolean => clip !== null

/** 复制：整组放进剪贴板，换掉原来放的。空组什么也不做。 */
export function copyDrawings(list: readonly Drawing[]): void {
  if (list.length === 0) return
  clip = structuredClone([...list])
}

/** 去掉粘贴 / 克隆出来的图形不该带的字段：id（由落点的一方给）、锁定、隐藏、按周期显示、所属窗格（粘贴落在主图的主价格轴上）。 */
function asNew(drawing: Drawing): NewDrawing {
  const copy: Record<string, unknown> = structuredClone(drawing)
  delete copy.id
  delete copy.locked
  delete copy.hidden
  delete copy.visibility
  delete copy.owner
  return copy as unknown as NewDrawing
}

/** 剪贴板里的每一个绘图，作为新图形（没有 id）。 */
export function pasteAllAsNew(): NewDrawing[] {
  return (clip ?? []).map(asNew)
}

/** 克隆：同样的工具与样式，每个点的价格抬高 0.5%，让它在图上和原来错开。 */
export function cloneAsNew(list: readonly Drawing[]): NewDrawing[] {
  return list.map((drawing) => {
    const copy = asNew(drawing) as NewDrawing & {
      points: { time: unknown; price: number }[]
      anchored?: { x: number; y: number }
    }
    copy.points = copy.points.map((point) => ({ ...point, price: point.price * CLONE_PRICE_STEP }))
    if (copy.anchored) copy.anchored = { x: copy.anchored.x, y: Math.min(1, copy.anchored.y + CLONE_ANCHOR_STEP) }
    return copy
  })
}
