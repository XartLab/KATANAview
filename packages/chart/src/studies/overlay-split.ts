// SPDX-License-Identifier: AGPL-3.0-only
import type { StudyOutput } from './types'

// 非叠加指标里带 forceOverlay 的输出（Pine 的 force_overlay=true）要拆到主图上按主图价格轴缩放与绘制，
// 其余留在副图上按副图自己的价格轴独立缩放，互不挤压。

function hasForced(output: StudyOutput): boolean {
  return (
    output.plots.some((plot) => plot.forceOverlay === true) ||
    (output.anchors?.some((plot) => plot.forceOverlay === true) ?? false) ||
    (output.labels?.some((label) => label.forceOverlay === true) ?? false) ||
    (output.tables?.some((table) => table.forceOverlay === true) ?? false)
  )
}

/** 从非叠加指标输出里拆出强制叠到主图的部分（plot、两端都强制的 band、label、table）；没有时返回 null。 */
export function forcedStudyOutput(output: StudyOutput): StudyOutput | null {
  if (!hasForced(output)) return null
  const plots = output.plots.filter((plot) => plot.forceOverlay === true)
  const anchors = output.anchors?.filter((plot) => plot.forceOverlay === true)
  const keys = new Set([...plots, ...(anchors ?? [])].map((plot) => plot.key))
  const bands = output.bands.filter((band) => keys.has(band.upper) && keys.has(band.lower))
  const labels = output.labels?.filter((label) => label.forceOverlay === true)
  const tables = output.tables?.filter((table) => table.forceOverlay === true)
  if (plots.length === 0 && bands.length === 0 && (labels?.length ?? 0) === 0 && (tables?.length ?? 0) === 0)
    return null
  return {
    plots,
    bands,
    levels: [],
    levelBands: [],
    ...(anchors && anchors.length > 0 ? { anchors } : {}),
    ...(labels && labels.length > 0 ? { labels } : {}),
    ...(tables && tables.length > 0 ? { tables } : {}),
  }
}

/** 去掉非叠加指标输出里强制叠到主图的部分，只保留留在副图上的内容；没有强制叠加项时原样返回。 */
export function paneStudyOutput(output: StudyOutput): StudyOutput {
  if (!hasForced(output)) return output
  const plots = output.plots.filter((plot) => plot.forceOverlay !== true)
  const anchors = output.anchors?.filter((plot) => plot.forceOverlay !== true)
  const keys = new Set([...plots, ...(anchors ?? [])].map((plot) => plot.key))
  const bands = output.bands.filter((band) => keys.has(band.upper) && keys.has(band.lower))
  const labels = output.labels?.filter((label) => label.forceOverlay !== true)
  const tables = output.tables?.filter((table) => table.forceOverlay !== true)
  const next: StudyOutput = {
    ...output,
    plots,
    bands,
  }
  if (anchors && anchors.length > 0) next.anchors = anchors
  else delete next.anchors
  if (labels && labels.length > 0) next.labels = labels
  else delete next.labels
  if (tables && tables.length > 0) next.tables = tables
  else delete next.tables
  return next
}
