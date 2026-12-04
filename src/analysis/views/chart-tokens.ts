// SPDX-License-Identifier: AGPL-3.0-only
import type { ChartColors } from '@katanaview/chart'

// 分析组件里的图表包小图（#2661 的日 K 与分时）读主题色：跟图表面板（panels/chart/LiveChart.tsx 的 chartOptions）同一套 token，
// 只取画这两张图要的几样，换主题、换涨跌配色跟着变（读的是算好的颜色，建图时读一次，主题变了格子会重建）。

export type ChartTokens = {
  background: string
  text: string
  up: string
  down: string
  crosshairLabel: string
  crosshairLabelText: string
  /** 选中那天的竖带。 */
  selection: string
  /** 均价线。 */
  average: string
  /** 对比线的系列色 1–6。 */
  series: string[]
}

/** #rrggbb（或 #rgb）→ 带不透明度的 rgba；认不出的原样返回（不透明），不会画错颜色只会浓一点。 */
export function alpha(color: string, opacity: number): string {
  const hex = color.trim()
  const full = /^#[0-9a-f]{3}$/i.test(hex) ? `#${hex[1]}${hex[1]}${hex[2]}${hex[2]}${hex[3]}${hex[3]}` : hex
  if (!/^#[0-9a-f]{6}$/i.test(full)) return color
  const value = Number.parseInt(full.slice(1), 16)
  return `rgba(${(value >> 16) & 255},${(value >> 8) & 255},${value & 255},${opacity})`
}

export function readChartTokens(element: Element): ChartTokens {
  const style = getComputedStyle(element)
  const css = (name: string, fallback: string) => style.getPropertyValue(name).trim() || fallback
  const accent = css('--signal-orange', '#ff6a1f')
  return {
    background: css('--bg-100', '#141311'),
    text: css('--ink-300', '#8f887a'),
    up: css('--pnl-up', '#5bd36b'),
    down: css('--pnl-down', '#ff5a5a'),
    crosshairLabel: css('--bg-400', '#26231e'),
    crosshairLabelText: css('--ink-100', '#ede6d6'),
    selection: alpha(css('--ink-100', '#ede6d6'), 0.12),
    average: css('--signal-amber', '#ffc03a'),
    series: [1, 2, 3, 4, 5, 6].map((n) => css(`--series-${n}`, accent)),
  }
}

/** 图表包的颜色：K 线与成交量用涨跌色（量柱压 32% 透明，同图表面板的做法）。 */
export function chartColors(tokens: ChartTokens): Partial<ChartColors> {
  return {
    background: tokens.background,
    text: tokens.text,
    textMuted: tokens.text,
    crosshairLabel: tokens.crosshairLabel,
    crosshairLabelText: tokens.crosshairLabelText,
    up: tokens.up,
    down: tokens.down,
    upBorder: tokens.up,
    downBorder: tokens.down,
    upWick: tokens.up,
    downWick: tokens.down,
    volumeUp: alpha(tokens.up, 0.32),
    volumeDown: alpha(tokens.down, 0.32),
    baselineUp: tokens.up,
    baselineDown: tokens.down,
    lineSeries: tokens.text,
  }
}
