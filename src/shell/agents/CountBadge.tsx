// SPDX-License-Identifier: AGPL-3.0-only
import { badgeText, type BadgeMode } from '../menus/top-menu'

// 数字徽标（#2784）：顶栏菜单项右上的小数字，最多写到 99，再多写「99+」；0 与取不到（null）不画（不写 0，也不编）。
// on 用醒目的状态色；muted（静音）数字照写、用不抢眼的中性色。颜色只读语义 token（top-menu.css）。通用的件，以后搬到 KatanaUI。

export function CountBadge({ count, mode }: { count: number | null; mode: Exclude<BadgeMode, 'off'> }) {
  const text = badgeText(count)
  if (text === null) return null
  return (
    <span
      className="kc-count-badge"
      data-mode={mode}
      data-wide={text.length > 1 ? 'true' : undefined}
      aria-hidden="true"
    >
      {text}
    </span>
  )
}
