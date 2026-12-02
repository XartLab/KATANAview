// SPDX-License-Identifier: AGPL-3.0-only
import { Switch } from '@katana-ui/react'

// 开关。外面的用法不变（checked / onChange / disabled / label），里面换成 @katana-ui/react 的 Switch（Radix 底座，#1774 试做、#1838 并入包）：
// 样式是包里的 Tailwind 类，颜色走 token；圆钮滑过去走 snappy 弹簧，按住时压扁一点（动效在包的 theme/motion.css）。
// 原来是 Base UI 的 Switch 加 ui.css 里的 .k-sw 皮肤。

/**
 * 开关：标准拨动开关（圆钮 + 轨道，开时圆钮滑到右边、轨道着色）。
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
  return <Switch checked={checked} disabled={disabled} aria-label={label} onCheckedChange={(next) => onChange(next)} />
}
