// SPDX-License-Identifier: AGPL-3.0-only
import { turnKnobs, type Knob } from '../../analysis/pine/knobs'
import type { PanelHost } from '../kit/host'
import type { StrategyRun } from '../kit/order/strategy-runs'
import type { ActionResult } from '../kit/types'

/** 把这一组写回图上：脚本声明的参数存进图层；写死在源码里的改源码，脚本库里那份一起改，编辑器打开是同一份。 */
export async function applyKnobs(
  host: PanelHost,
  run: StrategyRun,
  turns: readonly (readonly [Knob, number])[],
): Promise<ActionResult> {
  const layer = host.store
    .get()
    .workspace.workspaces.flatMap(({ layout }) => layout.panes.flatMap(({ widgets }) => widgets))
    .find(({ id }) => id === run.chartId)
    ?.config.layers.find(({ id }) => id === run.layerId)
  if (!layer?.script) return { ok: false, message: '' }
  const { source, inputs } = turnKnobs(layer.script, {}, turns)
  if (source !== layer.script && layer.scriptId) {
    const saved = await host.scriptLibraryAction({
      type: 'edit',
      id: layer.scriptId,
      previous: layer.script,
      script: source,
    })
    if (!saved.ok) return saved
  }
  return host.panelAction(run.chartId, {
    type: 'layer',
    id: run.layerId,
    ...(source === layer.script ? {} : { script: source }),
    ...(Object.keys(inputs).length > 0 ? { params: { ...layer.params, ...inputs } } : {}),
  })
}
