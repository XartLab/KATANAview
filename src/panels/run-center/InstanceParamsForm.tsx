// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { AI_KEY_ENV_NAME } from '@katanaview/market/wire/engine'
import { oldCodeNotice } from '../../connections/service/engine'
import { looksLikeSecret } from '../../connections/url-keys'
import { enumLabel, paramLabel, paramText, type InstanceRow } from './run-center-model'

// 实例的参数（#1478）。引擎还不支持运行中改参数（k-atana bridge.py 对 instance.set_params 直接回拒），所以只读展示；
// 引擎支持了再放出编辑和保存。
export function InstanceParamsForm({ row }: { row: InstanceRow }) {
  const { t } = useLingui()
  const { instance, schema } = row
  if (row.outdated) return <p className="kc-run-note-inline is-warn">{oldCodeNotice()}</p>
  if (!schema) return <p className="kc-run-empty">{t`这个实例对应的策略库条目没有参数说明。`}</p>
  return (
    <div className="kc-run-params" role="group" aria-label={t`${instance.id} 的参数`}>
      <p className="kc-run-note-inline" role="status">
        {t`只读：引擎还不支持运行中改参数。要改请删掉该实例，再按新参数重新挂。写在 engine.toml 里的实例删不掉。`}
      </p>
      <dl className="kc-run-fields">
        {Object.entries(schema.properties).map(([key, property]) => {
          // 写在 engine.toml 里的变量名格子可能误放了密钥本身：不显示
          const raw = instance.params[key]
          const hidden =
            key === 'model_key_env' && typeof raw === 'string' && !AI_KEY_ENV_NAME.test(raw) && looksLikeSecret(raw)
          const value = hidden ? t`已隐藏：看起来像密钥` : raw
          return (
            <div key={key} className="kc-run-field" title={property.description}>
              <dt>{paramLabel(key, property)}</dt>
              <dd>{property.enum && value !== undefined ? enumLabel(paramText(value)) : paramText(value ?? '—')}</dd>
            </div>
          )
        })}
      </dl>
    </div>
  )
}
