// SPDX-License-Identifier: AGPL-3.0-only
import type { PineResult } from '@katanaview/pine-wasm'
import { t } from '@lingui/core/macro'
import { runPine } from '../../analysis/pine/client'
import { declaresStrategy } from '../../analysis/pine/declaration'
import { pineSourceLimitError } from '../../analysis/pine/limits'
import { parseScript, SCRIPT_REF } from '../../analysis/script/definition'
import type { SavedScript } from '../../analysis/script/library'
import type { PanelHost } from './host'
import type { ActionResult, PanelAction, PanelInstance } from './types'

// 编辑器停笔后才保存。改仓位前还要核对尚未落盘的文本，不能用旧报告覆盖新稿。
const drafts = new Map<() => string, string>()
export function registerScriptDraft(id: string, read: () => string) {
  drafts.set(read, id)
  return () => {
    drafts.delete(read)
  }
}

export function hasNewDraft(id: string, source: string) {
  for (const [read, file] of drafts) if (file === id && read() !== source) return true
  return false
}

export async function checkPine(source: string): Promise<PineResult> {
  if (!source.trim()) return { ok: false, error: t`脚本为空，请粘贴代码` } as const
  if (!source.split('\n').some((line) => line.trim() && !line.trimStart().startsWith('//')))
    return { ok: false, error: t`只有注释，缺少可运行的 Pine 代码` } as const
  const overLimit = pineSourceLimitError(source)
  if (overLimit) return { ok: false, error: overLimit } as const
  const checked = await runPine({
    source,
    bars: new Float64Array(),
    intervalMs: 60000,
    ticker: '',
    tick: 0.01,
    inputs: {},
  })
  if (!checked.ok) return checked
  return checked.result
}

/** 这个脚本在图上的那一层；没加过是 undefined。 */
export const scriptLayer = (chart: PanelInstance, file: SavedScript) =>
  chart.config.layers.find((item) => item.ref === (file.language ?? SCRIPT_REF) && item.scriptId === file.id)

export function scriptAction(chart: PanelInstance, file: SavedScript): PanelAction {
  const ref = file.language ?? SCRIPT_REF
  const layer = scriptLayer(chart, file)
  return layer
    ? { type: 'layer', id: layer.id, script: file.script, hidden: false }
    : { type: 'addLayer', ref, script: file.script, scriptId: file.id }
}

export function applyFile(host: PanelHost, workspaceId: string, chartId: string, file: SavedScript): ActionResult {
  const workspace = host.store.get().workspace.workspaces.find((w) => w.id === workspaceId)
  const chart = workspace?.layout.panes.flatMap((p) => p.widgets).find((w) => w.id === chartId && w.kind === 'chart')
  if (!chart) return { ok: false, message: t`没有联动的图表` }
  const parsed = file.language ? null : parseScript(file.script)
  if (parsed && !parsed.ok) return { ok: false, message: parsed.problems[0] }
  const strategy = parsed ? !!parsed.definition.strategy : declaresStrategy(file.script)
  const action = scriptAction(chart, file)
  const result = host.panelAction(chartId, action)
  if (!result.ok || result.message) return result
  if (strategy) {
    const shown = host.showScriptPanel(chartId, 'backtest', action.type === 'layer' ? action.id : result.id)
    if (!shown.ok) {
      const base = action.type === 'layer' ? t`已更新图层` : t`已添加 ${file.name}`
      return { ok: true, message: `${base} · ${shown.message}` }
    }
  }
  return {
    ok: true,
    message: !chart.symbol ? t`请先选择图表品种` : action.type === 'layer' ? t`已更新图层` : t`已添加 ${file.name}`,
  }
}
