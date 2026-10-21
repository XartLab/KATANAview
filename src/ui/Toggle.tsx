// SPDX-License-Identifier: AGPL-3.0-only
import { Switch } from '@base-ui/react/switch'

// 组件卡 Controls · 开关（交互与无障碍走 Base UI）。外观是卡上的皮肤（ui.css）。

/** 开关：OpenMarket 的 on-off 胶囊（左字右点，不滑动、不拖），圆点是我们的 StatusLED。点击 / Space 切换。 */
export function Toggle({
  checked,
  onChange,
  disabled,
  label,
}: {
  checked: boolean
  onChange: (checked: boolean) => void
  disabled?: boolean
  label?: string
}) {
  return (
    <Switch.Root
      className="k-sw"
      checked={checked}
      disabled={disabled}
      aria-label={label}
      onCheckedChange={(next) => onChange(next)}
    >
      <span className="k-sw-text" aria-hidden="true">
        {checked ? '开' : '关'}
      </span>
      <Switch.Thumb className={checked ? 'k-led on' : 'k-led'} />
    </Switch.Root>
  )
}
