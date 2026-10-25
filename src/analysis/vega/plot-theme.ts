// SPDX-License-Identifier: AGPL-3.0-only

// Plot 的主题（决策记录 0039）：从 design/tokens.json 生成的 CSS 变量读出颜色，拼成 Vega-Lite 的 config。
// 先取四样：前景色（轴、标签）、背景、网格、强调色（默认标记的颜色）；多系列的分类色用 --series-*，色阶用 --seq-*，
// 这几组也在 tokens.json 里。主题只换根节点的 data-theme，所以换主题后重读一遍变量、重建图（useThemeRevision）。
// 字体取面板正文的计算字体：画布上的字画不出 CSS 变量。

export type ReadToken = (name: string) => string

const SERIES = [1, 2, 3, 4, 5, 6, 7].map((n) => `--series-${n}`)
const SEQUENTIAL = [100, 200, 300, 400, 500, 600].map((n) => `--seq-${n}`)

export function plotConfig(read: ReadToken, font: string): Record<string, unknown> {
  const ink = read('--ink-200')
  const muted = read('--ink-300')
  const strong = read('--ink-100')
  const line = read('--line-200')
  const grid = read('--chart-grid')
  const accent = read('--signal-orange')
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
      domainColor: line,
      tickColor: line,
      gridColor: grid,
      titleFontWeight: 'normal',
      labelPadding: 4,
    },
    legend: { ...text, symbolType: 'circle' },
    header: { ...text },
    mark: { color: accent, fill: accent },
    point: { filled: true, size: 36, opacity: 0.85 },
    bar: { fill: accent },
    rect: { fill: accent },
    area: { fill: accent, opacity: 0.35, line: { color: accent } },
    line: { stroke: accent, strokeWidth: 1.5 },
    rule: { stroke: ink },
    tick: { stroke: accent },
    text: { color: ink, font, fontSize: 11 },
    range: {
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
