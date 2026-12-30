// SPDX-License-Identifier: AGPL-3.0-only
import { currentRendering } from '../../styles/appearance'
import type { ColumnState, Settings } from '../kit/types'
import { BOOK_TEXT } from '../kit/market/book-defaults'

// OpenMarket DOM，2026-12-22 实测普通、紧凑的普通档 / 买一行分别为 20/34 和 16/28px。
/** 字号乘「设置 › 渲染」的全局缩放：行高、列宽跟着画出来的字走。 */
const scaled = (size: number) => Math.round(size * currentRendering().textScale)

// 布局和命中共用同一坐标。买一在屏幕外时不为它占位。
export function domDensity(settings: Settings) {
  const size = scaled(Number(settings.fontSize) || BOOK_TEXT.data)
  const custom = Number(settings.rowHeight) || 20
  const row = settings.density === 'compact' ? 16 : settings.density === 'comfortable' ? 20 : custom
  const middle = settings.density === 'compact' ? 28 : settings.density === 'comfortable' ? 34 : custom
  const rowHeight = Math.max(size, row)
  return { rowHeight, bestHeight: Math.max(rowHeight, middle, Math.ceil(size * 1.17)) }
}

export function domGrid(height: number, bestHeight: number, bestRow: number) {
  const extra = bestRow >= 0 ? bestHeight - height : 0
  const topOf = (i: number) => i * height + (i > bestRow ? extra : 0)
  const indexAt = (y: number) => {
    if (extra <= 0 || y < bestRow * height) return Math.floor(y / height)
    return Math.max(bestRow, Math.floor((y - extra) / height))
  }
  return { topOf, indexAt }
}

// 合并只在呈现时生效，恢复分列仍用原列序、列宽和显隐。按第一列的位置合并，避免把隐藏项挪到前面。
export function domColumns(columns: ColumnState[], settings: Settings): ColumnState[] {
  let result = columns.filter((c) => c.visible)
  function merge(a: string, b: string, target: string) {
    let placed = false
    result = result.flatMap((c) => {
      if (c.id !== a && c.id !== b && c.id !== target) return [c]
      if (placed) return []
      placed = true
      return [{ ...c, id: target }]
    })
  }
  if (settings.depthLayout === 'merged') merge('bids', 'asks', 'size')
  if (settings.flowLayout === 'merged') merge('buys', 'sells', 'buys')
  return result
}

// 列头和画布统一使用这一份宽度。宽屏继续按比例铺满，窄屏至少留一串可读数字的宽度。
// 常规量列按「−1234.56」的 8 个半角数字和两侧各 8px 边距算；合并成交列要容下两份读数。
export function domTracks(columns: ColumnState[], settings: Settings, priceText: string) {
  const font = scaled(Number(settings.fontSize) || BOOK_TEXT.data)
  const digits = Math.max(2, Number(settings.digits) || 0)
  const measure = (chars: number) => Math.ceil(chars * font * 0.65 + 16)
  const amount = measure(6 + digits)
  const tracks = columns.map((column) => {
    let min = amount
    if (column.id === 'price') min = Math.max(measure(priceText.length * 1.17), measure(8))
    if (column.id === 'combined' || (column.id === 'buys' && settings.flowLayout === 'merged')) min = amount * 2
    if (column.id === 'mine') min += 18
    if (column.id === 'signals') min = Math.max(min, 7 * font)
    return { ...column, width: Math.max(min, Math.round((column.width * amount) / 100)) }
  })
  return { tracks, minWidth: tracks.reduce((total, c) => total + c.width, 0) }
}

export function queueTracks(settings: Settings, mine = false) {
  const font = scaled(Number(settings.fontSize) || BOOK_TEXT.data)
  const tracks = (
    [
      ['mbo', 7.5],
      ['price', 5],
      ['size', 3.5],
      ['orderCount', 2.5],
      [mine ? 'mine' : 'combined', 6.5],
    ] as const
  ).map(([id, n]) => ({ id, visible: true, width: Math.ceil(n * font) }))
  return { tracks, minWidth: tracks.reduce((sum, c) => sum + c.width, 0) }
}
