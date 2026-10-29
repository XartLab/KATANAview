// SPDX-License-Identifier: AGPL-3.0-only
import { Select } from '../../ui/Select'

/** 输入控件：下拉（外观是 src/ui 的件），名字在上，选中项的 value 写进 /params/<名字>。 */
export function SelectView({
  label,
  value,
  options,
  onValue,
}: {
  label: string
  value: string | null
  options: readonly (readonly [string, string])[]
  onValue: (value: string) => void
}) {
  return (
    <div className="kc-an-field">
      <span className="kc-an-field-label">{label}</span>
      <Select value={value} options={options} onValue={onValue} label={label} width={160} />
    </div>
  )
}
