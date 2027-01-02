// SPDX-License-Identifier: AGPL-3.0-only
// 指标图例的薄适配：图层 + 读数 → indicator-legend/ 的行模型；行上的按钮照旧走 ctx 与宿主。
import type { StudyReadout } from '@katanaview/chart'
import { parseSymbolRef } from '@katanaview/market/catalog'
import type { PanelHost } from '../../kit/host'
import type { Layer, PanelContext, Settings } from '../../kit/types'
import type { CompareRowModel, IndicatorRowModel, LegendRowActions } from './indicator-legend/legend-contract'
import { indicatorDef } from './indicators'
import { compareText, layerTitle, layerValues } from '../hud/readout'
import { indicatorBackground, legendItems } from '../hud/status-line'

const unverified = (layer: Layer) => (layer.origin && layer.verified === false ? layer.origin : null)

export function indicatorRow(
  settings: Settings,
  layer: Layer,
  readout: StudyReadout | undefined,
  live: boolean,
): IndicatorRowModel {
  const items = legendItems(settings)
  return {
    id: layer.id,
    title: layerTitle(layer, { name: items.indicatorTitle, args: items.indicatorArgs }),
    fullName: indicatorDef(layer.ref)?.name,
    hidden: layer.hidden,
    background: indicatorBackground(settings, items.indicatorBg) ?? null,
    values: layerValues(layer, readout, live),
    showValues: items.indicatorValues,
    agent: unverified(layer),
    scriptId: layer.scriptId,
  }
}

export function compareRow(
  layer: Layer,
  value: { close: number | null; precision: number } | undefined,
  note: string | undefined,
  color: string | undefined,
): CompareRowModel {
  const ref = parseSymbolRef(String(layer.params?.symbol ?? ''))
  return {
    id: layer.id,
    code: ref.code,
    venue: ref.venue,
    color,
    hidden: layer.hidden,
    value: layer.hidden ? null : compareText(value),
    note,
    agent: unverified(layer),
  }
}

export const legendRowActions = (ctx: PanelContext, host: PanelHost): LegendRowActions => ({
  onSettings: (id) => ctx.openSettings(id),
  onToggle: (id, hidden) => ctx.dispatch({ type: 'layer', id, hidden }),
  onRemove: (id) => ctx.dispatch({ type: 'layer', id, remove: true }),
  onCode: (id, scriptId) => {
    // 旁边摆不下编辑器时退到这条指标的设置窗。
    if (!host.showScriptPanel(ctx.instance.id, 'editor', scriptId).ok) ctx.openSettings(id)
  },
  onVerify: (id) => host.verifyAgentWork(ctx.instance.id, id),
})
