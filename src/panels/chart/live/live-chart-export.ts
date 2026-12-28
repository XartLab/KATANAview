// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import { inferPrecision } from '@katanaview/chart'
import { formatFileStamp } from '../../../time/format'
import { downloadText } from '../../kit/download'
import type { PanelContext } from '../../kit/types'
import { chartCsv } from '../chart-data-csv'
import { copyImage } from '../copy-price'
import { layerDef, studyLabel } from '../indicators/studies'
import { liveCharts } from '../live-charts'
import { setViewNote } from '../timeframe/go-to'

/** 导出的文件名（截图、导出数据共用）：品种、周期、导出的时刻。 */
const exportName = (ctx: PanelContext, extension: string) =>
  `${(ctx.instance.symbol ?? 'chart').replace(/\//g, '_')}-${String(ctx.settings.timeframe)}-${formatFileStamp(Date.now())}.${extension}`

/** 截图照 TradingView：整张图（含坐标轴与十字线层）存成 PNG。 */
export function saveScreenshot(ctx: PanelContext) {
  const chart = liveCharts.get(ctx.instance.id)
  if (!chart) return
  const link = document.createElement('a')
  link.href = chart.screenshot().toDataURL('image/png')
  link.download = exportName(ctx, 'png')
  link.click()
}

/** 截图菜单的「复制图片」（照 TradingView 的 Copy image）：同一张 PNG 写进剪贴板，成没成都在图上提示一句。 */
export function copyScreenshot(ctx: PanelContext) {
  const chart = liveCharts.get(ctx.instance.id)
  if (!chart) return
  const id = ctx.instance.id
  chart.screenshot().toBlob((blob) => {
    if (!blob) return setViewNote(id, t`图片没复制：截图生成失败`)
    void copyImage(blob).then((result) => setViewNote(id, result.ok ? t`图片已复制到剪贴板` : result.message))
  }, 'image/png')
}

/**
 * 导出图表数据照 TradingView 的 Export chart data（格式见 chart-data-csv.ts）：图上已载入的全部柱（不只是看得见的），
 * 加上图上看得见的各指标；没有载入的柱什么也不导。
 */
export function exportChartData(ctx: PanelContext) {
  const chart = liveCharts.get(ctx.instance.id)
  const bars = chart?.mainSeries().bars()
  if (!chart || !bars?.length) return
  const layers = ctx.instance.config.layers
  const studies = chart.studyData().flatMap((data) => {
    const layer = layers.find((item) => item.id === data.id)
    const def = layer && layerDef(layer)
    return def ? [{ label: studyLabel(def, layer.params), precision: data.precision, plots: data.plots }] : []
  })
  const { precision, timeZone } = chart.options()
  downloadText(
    chartCsv({ bars, precision: precision ?? inferPrecision(bars), timeZone, studies }),
    exportName(ctx, 'csv'),
  )
}
