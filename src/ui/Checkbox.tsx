// SPDX-License-Identifier: AGPL-3.0-only
import { useId, type ReactNode } from 'react'
import { Checkbox as BoxCheckbox } from '@katana-ui/react'

// 勾选。外面的用法不变（checked / onChange / children / disabled / label），里面换成 @katana-ui/react 的 Checkbox（Radix 底座，#1774 试做、#1838 并入包）：
// 样式是包里的 Tailwind 类，颜色走 token；勾是描出来的（动效在包的 theme/motion.css）。原来是 Base UI 的 Checkbox 加 ui.css 里的 .k-ck-box 皮肤。
// 外面那层 .k-ck 只管方块与文字怎么排（ui.css），面板里有按它调间距的规则，留着。

/**
 * 勾选：带文字的（children）点文字也能切换，文字就是它的名字；没有文字的（表格里一行一个）必须给 label，读屏器才读得出它是哪一项。
 * 名字用 aria-labelledby / aria-label 直接挂在 role=checkbox 的元素上（axe 的 aria-toggle-field-name）。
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
      <BoxCheckbox
        id={id}
        checked={checked}
        disabled={disabled}
        aria-label={children ? undefined : label}
        aria-labelledby={children ? textId : undefined}
        // Radix 的勾选有第三种状态 indeterminate，我们不用：只有 true 算勾上。
        onCheckedChange={(next) => onChange(next === true)}
      />
      {children && (
        <label id={textId} htmlFor={id}>
          {children}
        </label>
      )}
    </span>
  )
}
