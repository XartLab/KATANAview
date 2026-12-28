// SPDX-License-Identifier: AGPL-3.0-only
import type { ChartColors } from '@katanaview/chart'
import { toHexColor } from '../../../styles/css-color'
import { labelInk } from '../../../styles/legible-ink'

// 小图（复盘日志的绩效曲线、类目柱图）用图表包画时的底色、字、网格、十字线：图表包自带的默认色是深色主题的（白色网格、深色十字线标签），
// 浅色主题（Paper）下看不清。这里从 CSS 变量读当前主题的颜色；调用方订阅 useThemeRevision，变了 applyOptions 重发一遍。
// 网格、坐标轴线用正文色压透明度（跟主图「设置 › 画布」留空时一样：网格 5%、轴线 8%），深色主题里就是原来的白色透明度。

export function chartThemeColors(element: Element): Partial<ChartColors> {
  const style = getComputedStyle(element)
  const css = (name: string) => style.getPropertyValue(name).trim()
  const value = css('--ink-100')
  // 图表包里有按 rgb 解析颜色的地方，压透明度要先统一成 #rrggbb（扩展配色可以用别的写法）。
  const under = style.colorScheme === 'light' ? '#ffffff' : '#000000'
  const surface = toHexColor(element.ownerDocument, css('--kc-surface'), under) ?? under
  const ink = toHexColor(element.ownerDocument, value, surface) ?? value
  const tint = (percent: number) => inkAlpha(ink, percent)
  return {
    background: css('--kc-surface'),
    text: css('--ink-300'),
    textMuted: css('--ink-300'),
    grid: tint(5),
    axisLine: tint(8),
    crosshair: tint(40),
    crosshairLabel: css('--kc-chart-label'),
    crosshairLabelText: labelInk(element, value, css('--kc-surface'), css('--kc-chart-label')),
    watermark: tint(10),
  }
}

/** #rrggbb 压透明度写成 rgba；认不出的颜色原样给（画布会忽略它）。 */
function inkAlpha(color: string, percent: number): string {
  const hex = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(color)
  if (!hex) return color
  return `rgba(${parseInt(hex[1], 16)},${parseInt(hex[2], 16)},${parseInt(hex[3], 16)},${percent / 100})`
}
