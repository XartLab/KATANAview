// SPDX-License-Identifier: AGPL-3.0-only
import { NumberInput } from '../../ui/NumberInput'

/** 输入控件：数字框（外观是 src/ui 的件，照 OpenMarket），名字在上，值写进 /params/<名字>（目录里绑好）。 */
export function NumberInputView({
  label,
  value,
  onValue,
  min,
  max,
  step,
  unit,
}: {
  label: string
  value: number
  onValue: (value: number) => void
  min?: number
  max?: number
  step?: number
  unit?: string
}) {
  return (
    <div className="kc-an-field">
      <span className="kc-an-field-label">{label}</span>
      <NumberInput value={value} onValue={onValue} min={min} max={max} step={step} unit={unit} label={label} />
    </div>
  )
}
