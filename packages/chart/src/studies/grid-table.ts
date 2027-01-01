// SPDX-License-Identifier: AGPL-3.0-only

/** Pine 的 size.* 或磅值数字。 */
export type StudyTextSize = 'auto' | 'tiny' | 'small' | 'normal' | 'large' | 'huge' | number

/** Pine table.new 的九宫格停靠位置。 */
export type StudyGridTablePosition =
  | 'top_left'
  | 'top_center'
  | 'top_right'
  | 'middle_left'
  | 'middle_center'
  | 'middle_right'
  | 'bottom_left'
  | 'bottom_center'
  | 'bottom_right'

export type StudyGridTableCell = {
  column: number
  row: number
  text: string
  textColor: string
  backgroundColor?: string
  textSize?: StudyTextSize
  columnSpan?: number
  rowSpan?: number
  textHAlign?: 'left' | 'center' | 'right'
  textVAlign?: 'top' | 'center' | 'bottom'
  width?: number
  height?: number
  tooltip?: string
}

export type StudyGridTable = {
  id?: number
  position: StudyGridTablePosition
  columns: number
  rows: number
  backgroundColor?: string
  borderColor?: string
  borderWidth?: number
  frameColor?: string
  frameWidth?: number
  cells: StudyGridTableCell[]
  forceOverlay?: boolean
}

/** 折线标注（Pine polyline.new）：按点顺序连成折线或平滑曲线，支持闭合与填充。 */
export type MarkPolyline = {
  points: { index: number; price: number }[]
  closed?: boolean
  lineColor?: string
  fillColor?: string
  width: number
  dashed?: boolean
  dotted?: boolean
  curved?: boolean
}

/** 线间填充的一条边界线。 */
export type MarkLinefillEdge = {
  from: { index: number; price: number }
  to: { index: number; price: number }
  extend?: 'none' | 'left' | 'right' | 'both'
}

/** 两条线段之间的填充区域（Pine linefill.new）。 */
export type MarkLinefill = {
  line1: MarkLinefillEdge
  line2: MarkLinefillEdge
  color: string
}
