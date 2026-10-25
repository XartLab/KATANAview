// SPDX-License-Identifier: AGPL-3.0-only

// Plot 的主题（决策记录 0039）：从 design/tokens.json 生成的 CSS 变量读出颜色，拼成 Vega-Lite 的 config。
// 先取四样：前景色（轴、标签）、背景、网格、强调色（默认标记的颜色）；多系列的分类色用 --series-*，色阶用 --seq-*，
// 这几组也在 tokens.json 里。
// 语义色（#1029）：config.range.tone = [up, down, accent, muted]，规格里写
//   "color": { "field": "side", "scale": { "domain": ["up", "down", "accent", "muted"], "range": "tone" }, "legend": null }
// 字段 side 的值是 up / down / accent / muted 之一，就取涨、跌（--div-pos、--div-neg，跟着涨跌约定换）、强调（--signal-orange）、弱化（--ink-300）。
// 写在规格里的 domain 决定每个名字对应哪一档，所以只用两档时 domain 写 ["up", "down"] 就行。
// 只留水平网格并调淡；轴线与刻度比文字更细更淡；标记不带整体不透明度，颜色才是 token 的原色。主题只换根节点的 data-theme，所以换主题后重读一遍变量、重建图（useThemeRevision）。
// 字体取面板正文的计算字体：画布上的字画不出 CSS 变量。

export type ReadToken = (name: string) => string

const SERIES = [1, 2, 3, 4, 5, 6, 7].map((n) => `--series-${n}`)
const SEQUENTIAL = [100, 200, 300, 400, 500, 600].map((n) => `--seq-${n}`)

export function plotConfig(read: ReadToken, font: string): Record<string, unknown> {
  const ink = read('--ink-200')
  const muted = read('--ink-300')
  const strong = read('--ink-100')
  const faint = read('--line-100')
  const grid = read('--chart-grid')
  const accent = read('--signal-orange')
  const up = read('--div-pos')
  const down = read('--div-neg')
  // 面板的底色（shell.css 的 .kc-panel）：图的背景跟它一样，不画出一块色差。
  const background = read('--bg-300')
  const text = {
    labelColor: muted,
    titleColor: muted,
    labelFont: font,
    titleFont: font,
    labelFontSize: 11,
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
    legend: { ...text, symbolType: 'circle' },
    header: { ...text },
    mark: { color: accent, fill: accent },
    point: { filled: true, size: 48, opacity: 1 },
    bar: { fill: accent },
    rect: { fill: accent },
    area: { fill: accent, opacity: 0.35, line: { color: accent } },
    line: { stroke: accent, strokeWidth: 1.5 },
    rule: { stroke: muted, strokeWidth: 1 },
    tick: { stroke: accent },
    text: { color: ink, font, fontSize: 11 },
    range: {
      tone: [up, down, accent, muted],
      category: SERIES.map(read),
      ramp: SEQUENTIAL.map(read),
      heatmap: SEQUENTIAL.map(read),
      diverging: [read('--div-neg'), read('--div-mid'), read('--div-pos')],
    },
  }
}

/** 读某个元素上的计算样式（变量已按当前主题解析）。 */
export function readTokens(element: Element): { read: ReadToken; font: string } {
  const style = getComputedStyle(element)
  return { read: (name) => style.getPropertyValue(name).trim(), font: style.fontFamily }
}
