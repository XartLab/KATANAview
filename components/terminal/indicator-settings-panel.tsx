'use client'

// IndicatorCatalogPanel + IndicatorSettingsPanel（issue #19）：K线面板设置齿轮打开的抽屉内容。
// 上半截是目录选择器（分类下拉 + 添加），下半截是已挂载指标实例列表，点开单条展开该指标的
// FieldSpec 参数表单（复用 settings-drawer.tsx 的 FieldSpecForm，issue #8 同款渲染）。
// 纯 UI 组件：不知道 kd-feed / ChartEngineAdapter，只认 IndicatorInstanceConfig[] 的增删改。

import { useState, type ChangeEvent } from 'react'
import { FieldSpecForm } from './settings-drawer'
import { INDICATOR_CATALOG, defaultParamsFor, getIndicatorDefinition } from '@/lib/indicators/catalog'

/** 一个挂载在 K 线面板上的指标实例：id 用于 seriesId 前缀 + 增删定位，params 走 FieldSpec 抽屉改动。 */
export type IndicatorInstanceConfig = {
  id: string
  indicatorId: string
  params: Record<string, boolean | string | number>
}

function newInstanceId(indicatorId: string): string {
  return `${indicatorId}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
}

export function IndicatorSettingsPanel({
  instances,
  onChange,
}: {
  instances: IndicatorInstanceConfig[]
  onChange: (next: IndicatorInstanceConfig[]) => void
}) {
  const [pickedId, setPickedId] = useState(INDICATOR_CATALOG[0]?.id ?? '')
  const [expandedId, setExpandedId] = useState<string | null>(null)

  function addInstance() {
    const def = getIndicatorDefinition(pickedId)
    if (!def) return
    const instance: IndicatorInstanceConfig = {
      id: newInstanceId(def.id),
      indicatorId: def.id,
      params: defaultParamsFor(def),
    }
    onChange([...instances, instance])
    setExpandedId(instance.id)
  }

  function removeInstance(id: string) {
    onChange(instances.filter((i) => i.id !== id))
    if (expandedId === id) setExpandedId(null)
  }

  function updateParams(id: string, params: Record<string, boolean | string | number>) {
    onChange(instances.map((i) => (i.id === id ? { ...i, params } : i)))
  }

  return (
    <div>
      <div className="settings-drawer-title md-typescale-label-large">指标目录</div>
      <div className="indicator-catalog-add">
        <select value={pickedId} onChange={(e: ChangeEvent<HTMLSelectElement>) => setPickedId(e.target.value)} aria-label="选择指标">
          {INDICATOR_CATALOG.map((def) => (
            <option key={def.id} value={def.id}>
              {def.label}
            </option>
          ))}
        </select>
        <button type="button" onClick={addInstance}>
          添加
        </button>
      </div>

      {instances.length > 0 && (
        <div className="indicator-instance-list">
          {instances.map((inst) => {
            const def = getIndicatorDefinition(inst.indicatorId)
            if (!def) return null
            const expanded = expandedId === inst.id
            return (
              <div key={inst.id}>
                <div className="indicator-instance-row">
                  <button
                    type="button"
                    className="indicator-instance-label md-typescale-body-small"
                    aria-expanded={expanded}
                    onClick={() => setExpandedId(expanded ? null : inst.id)}
                  >
                    <md-icon aria-hidden="true" style={{ fontSize: 14, verticalAlign: 'middle' }}>
                      {expanded ? 'expand_less' : 'expand_more'}
                    </md-icon>{' '}
                    {def.label}
                  </button>
                  <button
                    type="button"
                    className="indicator-instance-remove"
                    aria-label={`移除 ${def.label}`}
                    onClick={() => removeInstance(inst.id)}
                  >
                    <md-icon aria-hidden="true">close</md-icon>
                  </button>
                </div>
                {expanded && def.paramsSchema.length > 0 && (
                  <div className="indicator-instance-params">
                    <FieldSpecForm
                      schema={def.paramsSchema}
                      values={inst.params}
                      onChange={(next) => updateParams(inst.id, next)}
                    />
                  </div>
                )}
                {expanded && def.paramsSchema.length === 0 && (
                  <div className="indicator-instance-params md-typescale-body-small">
                    该指标无可调参数
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
