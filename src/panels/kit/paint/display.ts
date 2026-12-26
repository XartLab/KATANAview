// SPDX-License-Identifier: AGPL-3.0-only
// 画布这一侧的渲染设置：画图 Worker 里由主线程发来（main.tsx），帧率与文字对齐照它。

export type DisplayMessage = { type: 'display'; frameCap: number; snapText: boolean }

let display = { frameCap: 0, snapText: true }
export const setDisplay = (next: DisplayMessage) => {
  display = { frameCap: next.frameCap, snapText: next.snapText }
}
export const frameCap = () => display.frameCap

/**
 * 文字起点对到整设备像素（更锐利）。右对齐、居中时起点是算出来的小数，所以换成左对齐后再取整。
 * 浏览器只能对整串的起点，字与字之间仍是子像素。关了设置、或没给像素比（测试）时原样返回。
 */
export function textOrigin(
  g: { measureText(text: string): { width: number } },
  value: string,
  x: number,
  align: CanvasTextAlign,
  ratio: number | undefined,
  maxWidth = Infinity,
): { x: number; align: CanvasTextAlign } {
  if (!display.snapText || ratio === undefined) return { x, align }
  const width = align === 'right' || align === 'center' ? Math.min(g.measureText(value).width, maxWidth) : 0
  const left = align === 'right' ? x - width : align === 'center' ? x - width / 2 : x
  return { x: Math.round(left * ratio) / ratio, align: 'left' }
}

export const snapY = (y: number, ratio: number | undefined) =>
  !display.snapText || ratio === undefined ? y : Math.round(y * ratio) / ratio
