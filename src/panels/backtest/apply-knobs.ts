// SPDX-License-Identifier: AGPL-3.0-only
import { turnKnobs, type Knob } from '../../analysis/pine/knobs'
import type { PanelHost } from '../kit/host'
import type { StrategyRun } from '../kit/order/strategy-runs'
import type { ActionResult } from '../kit/types'

/** 这份策略在图上的哪一层。 */
export function layerOf(host: PanelHost, run: StrategyRun) {
  const chart = host.store
    .get()
    .workspace.workspaces.flatMap(({ layout }) => layout.panes.flatMap(({ widgets }) => widgets))
    .find(({ id }) => id === run.chartId)
  const layer = chart?.config.layers.find(({ id }) => id === run.layerId)
  return chart && layer ? { chart, layer } : null
}

/** 把这一组写回图上：脚本声明的参数存进图层；写死在源码里的改源码，脚本库里那份一起改，编辑器打开是同一份。 */
export async function applyKnobs(
  host: PanelHost,
  run: StrategyRun,
  turns: readonly (readonly [Knob, number])[],
): Promise<ActionResult> {
  const found = layerOf(host, run)
  if (!found?.layer.script) return { ok: false, message: '' }
  const { chart, layer } = found
  const { source, inputs } = turnKnobs(layer.script!, {}, turns)
  if (source !== layer.script) {
    const saved = await host.saveStrategyLayer(chart, run.layerId, source, () => true)
    if (!saved.ok || Object.keys(inputs).length === 0) return saved
  }
  return host.panelAction(run.chartId, { type: 'layer', id: run.layerId, params: { ...layer.params, ...inputs } })
}
