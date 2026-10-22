// SPDX-License-Identifier: AGPL-3.0-only
import { Switch } from '@base-ui/react/switch'

// 组件卡 Controls · 开关（交互与无障碍走 Base UI）。外观是卡上的皮肤（ui.css）。

/**
 * 开关：标准拨动开关（圆钮 + 轨道，开时圆钮滑到右边、轨道着色），照 OpenMarket 设置栏里的开关（2026-10-17 读自它的截图）。
 * 点击 / Space 切换；状态在 aria-checked 上，不靠颜色一个通道传达（圆钮的位置也变）。
 */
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
      <Switch.Thumb className="k-sw-thumb" />
    </Switch.Root>
  )
}
