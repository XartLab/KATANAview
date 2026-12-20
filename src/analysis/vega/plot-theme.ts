// SPDX-License-Identifier: AGPL-3.0-only

// Plot 的主题（决策记录 0039）：从 @katana-ui/tokens 的 tokens.json 生成的 CSS 变量读出颜色，拼成 Vega-Lite 的 config。
// 先取四样：前景色（轴、标签）、背景、网格、强调色（默认标记的颜色）；多系列的分类色用 --series-*，色阶用 --seq-*，
// 这几组也在 tokens.json 里。
// 语义色（#1029）：config.range.tone = [up, down, accent, muted]，规格里写
//   "color": { "field": "side", "scale": { "domain": ["up", "down", "accent", "muted"], "range": "tone" }, "legend": null }
// 字段 side 的值是 up / down / accent / muted 之一，就取涨、跌（--div-pos、--div-neg，跟着涨跌约定换）、强调（--signal-orange）、弱化（--ink-300）。
// 写在规格里的 domain 决定每个名字对应哪一档，所以只用两档时 domain 写 ["up", "down"] 就行。
// 柱与面（#1034，照 dataviz.md §2–§3、readability §14）：大面积不用全饱和涨跌色。config.range.soft = [涨 200 档, 跌 200 档, 强调的暗档 seq-300, 弱化]，
// 语义同 tone；柱与面的默认填充是点阵纹理（plot-dots.ts），规格里按涨跌写 fill: { expr: 'dotUp' | 'dotDown' }；全饱和（tone）只给极值，比如最近收盘那一根。
// 柱：binSpacing 2 即柱间 2px 面板色间隙，顶端 2px 圆角；线 2px，参照线（rule）1px 虚线；点 9px（≥ 8px）。
// 只留水平网格并调淡；轴线与刻度比文字更细更淡；标记不带整体不透明度，颜色才是 token 的原色。主题只换根节点的 data-theme，所以换主题后重读一遍变量、重建图（useThemeRevision）。
// 字体取面板正文的计算字体：画布上的字画不出 CSS 变量。

import { DOT_NEUTRAL } from './plot-dots'

export type ReadToken = (name: string) => string

const SERIES = [1, 2, 3, 4, 5, 6, 7].map((n) => `--series-${n}`)
const SEQUENTIAL = [100, 200, 300, 400, 500, 600].map((n) => `--seq-${n}`)
/**
 * 不带涨跌意味的分类色（config.range.neutral，#2654 评审）：只取蓝、紫、青三档系列色。系列色里的 --series-1 橙（同强调色）、
 * --series-3 绿、--series-7 玫红、--series-5 金挨着涨红跌绿的读数容易被读成涨跌（A 股涨红跌绿，国际约定反过来，两种约定下红绿都撞），
 * 所以几条线只是「哪一条」、不是「涨还是跌」时（如站上 MA5 / MA20 / MA60 的占比），规格写 "scale": { "range": "neutral" }。最多分三类。
 */
const NEUTRAL_SERIES = [2, 4, 6].map((n) => `--series-${n}`)

export function plotConfig(read: ReadToken, font: string, mono: string = font): Record<string, unknown> {
  const ink = read('--ink-200')
  const muted = read('--ink-300')
  const strong = read('--ink-100')
  const faint = read('--line-100')
  const grid = read('--chart-grid')
  const axis = read('--chart-axis')
  const upSoft = read('--div-pos-200')
  const downSoft = read('--div-neg-200')
  const accentSoft = read('--seq-300')
  const accent = read('--signal-orange')
  const up = read('--div-pos')
  const down = read('--div-neg')
  // 面板的底色（shell.css 的 .kc-panel）：图的背景跟它一样，不画出一块色差。
  const background = read('--bg-300')
  // 轴上的数是 num-sm（font-mono 10px），轴标题与图例是汉字，用正文字体。
  const text = {
    labelColor: axis,
    titleColor: muted,
    labelFont: mono,
    titleFont: font,
    labelFontSize: 10,
    titleFontSize: 11,
  }
  return {
    background,
    font,
    padding: 8,
    view: { stroke: 'transparent' },
    title: { color: strong, font, fontSize: 12, fontWeight: 500, anchor: 'start' },
    axis: {
      ...text,
      domainColor: faint,
      domainWidth: 1,
      tickColor: faint,
      tickWidth: 1,
      tickSize: 3,
      grid: false,
      titleFontWeight: 'normal',
      titlePadding: 8,
      labelPadding: 4,
    },
    axisY: { grid: true, gridColor: grid, gridWidth: 1, domain: false, ticks: false },
    legend: { ...text, labelFont: font, symbolType: 'circle' },
    header: { ...text, labelFont: font },
    mark: { color: accent, fill: accent },
    point: { filled: true, size: 81, opacity: 1 },
    bar: {
      fill: { expr: DOT_NEUTRAL },
      binSpacing: 2,
      cornerRadiusTopLeft: 2,
      cornerRadiusTopRight: 2,
    },
    rect: { fill: accent },
    area: { fill: { expr: DOT_NEUTRAL }, line: { color: accent, strokeWidth: 2 } },
    line: { stroke: accent, strokeWidth: 2 },
    rule: { stroke: muted, strokeWidth: 1, strokeDash: [4, 3] },
    tick: { stroke: accent },
    text: { color: ink, font, fontSize: 11 },
    range: {
      tone: [up, down, accent, muted],
      soft: [upSoft, downSoft, accentSoft, muted],
      category: SERIES.map(read),
      neutral: NEUTRAL_SERIES.map(read),
      ramp: SEQUENTIAL.map(read),
      heatmap: SEQUENTIAL.map(read),
      diverging: [read('--div-neg'), read('--div-mid'), read('--div-pos')],
    },
  }
}

/** 读某个元素上的计算样式（变量已按当前主题解析）。 */
export function readTokens(element: Element): { read: ReadToken; font: string; mono: string } {
  const style = getComputedStyle(element)
  const read = (name: string) => style.getPropertyValue(name).trim()
  return { read, font: style.fontFamily, mono: read('--font-mono') || style.fontFamily }
}
