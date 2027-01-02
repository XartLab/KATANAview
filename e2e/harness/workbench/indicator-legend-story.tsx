// SPDX-License-Identifier: AGPL-3.0-only
import { useState } from 'react'
import { CompareRow } from '../../../src/panels/chart/indicators/indicator-legend/CompareRow'
import { IndicatorRow } from '../../../src/panels/chart/indicators/indicator-legend/IndicatorRow'
import type { LegendRowActions } from '../../../src/panels/chart/indicators/indicator-legend/legend-contract'
import { compareRow, indicatorRow } from '../../../src/panels/chart/indicators/indicator-rows'
import type { Layer, Settings } from '../../../src/panels/kit/types'
import { COMPARE, COMPARE_VALUE, LAYERS, READOUTS } from './fixtures'

/** 指标图例行：图层与读数走应用同一份适配（indicator-rows.ts），读数是模拟行情上真算出来的。 */
export function IndicatorLegendStory() {
  const [layers, setLayers] = useState<Layer[]>([COMPARE, ...LAYERS])
  const [settings, setSettings] = useState<Settings>({})
  const [log, setLog] = useState<string[]>([])
  const note = (line: string) => setLog((lines) => [line, ...lines].slice(0, 12))
  const actions: LegendRowActions = {
    onSettings: (id) => note(`settings ${id}`),
    onToggle: (id, hidden) => {
      note(`toggle ${id} → ${hidden ? 'hidden' : 'shown'}`)
      setLayers((all) => all.map((layer) => (layer.id === id ? { ...layer, hidden } : layer)))
    },
    onRemove: (id) => {
      note(`remove ${id}`)
      setLayers((all) => all.filter((layer) => layer.id !== id))
    },
    onCode: (id, scriptId) => note(`code ${id} ${scriptId}`),
    onVerify: (id) => {
      note(`verify ${id}`)
      setLayers((all) => all.map((layer) => (layer.id === id ? { ...layer, verified: true } : layer)))
    },
  }
  const flag = (key: string, label: string) => (
    <label>
      <input
        type="checkbox"
        checked={settings[key] !== false}
        onChange={(event) => setSettings({ ...settings, [key]: event.target.checked })}
      />
      {label}
    </label>
  )
  return (
    <div className="kc-wb-row">
      <div>
        <div className="kc-wb-flags">
          {flag('legendIndicatorTitle', '指标名')}
          {flag('legendIndicatorArgs', '参数')}
          {flag('legendIndicatorValues', '指标值')}
          <button type="button" onClick={() => setLayers([COMPARE, ...LAYERS])}>
            重置
          </button>
        </div>
        <div className="kc-wb-legend">
          <div className="kc-legend" style={{ position: 'static' }}>
            {layers.map((layer) =>
              layer.id === COMPARE.id ? (
                <CompareRow
                  key={layer.id}
                  row={compareRow(layer, COMPARE_VALUE, undefined, '#ffb74d')}
                  actions={actions}
                />
              ) : (
                <IndicatorRow
                  key={layer.id}
                  row={indicatorRow(settings, layer, READOUTS.get(layer.id), true)}
                  actions={actions}
                />
              ),
            )}
          </div>
        </div>
      </div>
      <pre className="kc-wb-log" aria-label="动作日志">
        {log.join('\n')}
      </pre>
    </div>
  )
}
