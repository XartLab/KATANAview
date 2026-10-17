// SPDX-License-Identifier: AGPL-3.0-only
import { Checkbox as BaseCheckbox } from '@base-ui/react/checkbox'
import { useId, type ReactNode } from 'react'

// 组件卡 Controls · 勾选（交互与无障碍走 Base UI）。外观是卡上的皮肤（ui.css）。

/**
 * 勾选：带文字的（children）点文字也能切换，文字就是它的名字；没有文字的（表格里一行一个）必须给 label，读屏器才读得出它是哪一项。
 * Base UI 的 Checkbox.Root 渲染成 span[role=checkbox]，id 落在旁边隐藏的 input 上，`<label for>` 标不到 span，所以名字要用
 * aria-labelledby / aria-label 直接挂在 span 上（axe 的 aria-toggle-field-name）。
 */
export function Checkbox({
  checked,
  onChange,
  children,
  disabled,
  label,
}: {
  checked: boolean
  onChange: (checked: boolean) => void
  children?: ReactNode
  disabled?: boolean
  label?: string
}) {
  const id = useId()
  const textId = `${id}-text`
  return (
    <span className="k-ck">
      <BaseCheckbox.Root
        id={id}
        className="k-ck-box"
        checked={checked}
        disabled={disabled}
        aria-label={children ? undefined : label}
        aria-labelledby={children ? textId : undefined}
        onCheckedChange={(next) => onChange(next)}
      />
      {children && (
        <label id={textId} htmlFor={id}>
          {children}
        </label>
      )}
    </span>
  )
}
