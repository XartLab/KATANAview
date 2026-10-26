// SPDX-License-Identifier: AGPL-3.0-only
import type { Drawing, LineStyle } from '@katanaview/chart'
import { toolbarGroups, visibleColors, type ColorButton, type Group, type ToolbarGroups } from './toolbar-groups'

// 编辑条作用在整个选中上（#693）：照 TradingView 选了几个画图以后浮动编辑条照样出现，改颜色、线宽、线型一次改全部
// （「How to change the color of multiple tools at once?」：select the desired text, line, or background color,
// and it will be applied immediately to all selected tools，2026-10-26 读自 tradingview.com/support/solutions/43000677803）。
// 每个按钮只在选中的每一个都有它时才出现；按钮读的是全部的值（不一致读作 mixed），写的时候每个绘图按自己那种工具的组写
// （斐波那契的线色写到全部层级，趋势线写 color），所以跟单个选中时走的是同一套组。

/** 编辑条上的一组按钮：跟 toolbarGroups 同形，但 get / set 对每个绘图换成它自己那种工具的组。 */
export type BatchGroups = ToolbarGroups

const ID_TITLES: Record<ColorButton['id'], string> = {
  'line-tool-color': 'Line tool colors',
  'background-color': 'Line tool backgrounds',
  'text-color': 'Line tool text colors',
}

/** 第 nth 个 id 是 id 的颜色按钮（一种工具可以有两个同类按钮，比如仓位的止盈、止损背景）。 */
function colorOf(d: Drawing, id: ColorButton['id'], nth: number): ColorButton | undefined {
  return toolbarGroups(d).colors.filter((button) => button.id === id)[nth]
}

/** 把「每个绘图自己的组」拼成一组：读时取这个绘图的，写时按传进来的（绘图层里最新的）绘图找它的组；没有这组的不动。 */
function perDrawing<T>(own: (d: Drawing) => Group<T> | undefined): Group<T> {
  return {
    get: (d) => own(d)?.get(d) ?? [],
    set: (d, s, v) => own(d)?.set(d, s, v) ?? s,
  }
}

/** 选中的这些绘图共有的编辑条按钮；只有一个时就是它自己的那组按钮（次序、标题都不变）。 */
export function batchGroups(drawings: readonly Drawing[]): BatchGroups {
  if (drawings.length === 0) return { colors: [] }
  const [first, ...rest] = drawings
  const counts = new Map<ColorButton['id'], number>()
  const colors: ColorButton[] = []
  for (const button of visibleColors(first)) {
    const nth = counts.get(button.id) ?? 0
    counts.set(button.id, nth + 1)
    const others = rest.map((d) => visibleColors(d).filter((b) => b.id === button.id)[nth])
    if (others.some((b) => b === undefined)) continue
    const title = others.every((b) => b!.title === button.title) ? button.title : ID_TITLES[button.id]
    colors.push({ id: button.id, title, group: perDrawing((d) => colorOf(d, button.id, nth)?.group) })
  }
  const all = drawings.map(toolbarGroups)
  const width = all.every((g) => g.width)
    ? {
        ...perDrawing<number>((d) => toolbarGroups(d).width),
        ...(all.every((g) => g.width?.highlighter) ? { highlighter: true } : {}),
      }
    : undefined
  const style = all.every((g) => g.style) ? perDrawing<LineStyle>((d) => toolbarGroups(d).style) : undefined
  const fontSize = all.every((g) => g.fontSize) ? perDrawing<number>((d) => toolbarGroups(d).fontSize) : undefined
  return { colors, width, style, fontSize }
}
