// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import type { DatasetField } from '@katanaview/market/wire/dataset'
import { pageFieldName, unitName } from '../../analysis/user-page-columns'

// 选列（#2783）：数据集的每个字段一枚药丸，点一下加进列、再点一下拿掉；列的次序就是点的次序，药丸上标第几列。
// 药丸下写字段的类型与单位，按字段声明的来（「数值 · %」「文字」），不猜。应搬到 KatanaUI（通用的「从一组字段里挑、带次序」）。
export function PageColumnsField({
  fields,
  value,
  onValue,
  label,
  errors,
}: {
  fields: readonly DatasetField[]
  value: readonly string[]
  onValue: (next: string[]) => void
  label: string
  errors: readonly string[]
}) {
  const { t, i18n } = useLingui()
  const typeName = (field: DatasetField): string => {
    const kind =
      field.type === 'number' ? t`数值` : field.type === 'time' ? t`时间` : field.type === 'boolean' ? t`是否` : t`文字`
    return field.unit ? `${kind} · ${unitName(i18n, field.unit)}` : kind
  }
  return (
    <fieldset className="kc-upage-field">
      <legend>{label}</legend>
      <div className="kc-upage-chips" role="group" aria-label={label}>
        {fields.map((field) => {
          const at = value.indexOf(field.name)
          const name = pageFieldName(i18n, field, field.name)
          return (
            <button
              type="button"
              key={field.name}
              className="kc-upage-chip"
              aria-pressed={at >= 0}
              title={`${name} · ${field.name} · ${typeName(field)}`}
              onClick={() => onValue(at >= 0 ? value.filter((item) => item !== field.name) : [...value, field.name])}
            >
              {at >= 0 && (
                <span className="kc-upage-chip-order" aria-hidden="true">
                  {at + 1}
                </span>
              )}
              <span className="kc-upage-chip-name">{name}</span>
              <span className="kc-upage-chip-type">{typeName(field)}</span>
            </button>
          )
        })}
      </div>
      {errors.map((text) => (
        <p key={text} className="kc-upage-error" role="alert">
          {text}
        </p>
      ))}
    </fieldset>
  )
}
