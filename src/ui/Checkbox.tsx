import { Checkbox as BaseCheckbox } from '@base-ui/react/checkbox'
import { useId, type ReactNode } from 'react'

// 组件卡 Controls · 勾选（交互与无障碍走 Base UI）。外观是卡上的皮肤（ui.css）。

export function Checkbox({
  checked,
  onChange,
  children,
  disabled,
}: {
  checked: boolean
  onChange: (checked: boolean) => void
  children?: ReactNode
  disabled?: boolean
}) {
  const id = useId()
  return (
    <span className="k-ck">
      <BaseCheckbox.Root
        id={id}
        className="k-ck-box"
        checked={checked}
        disabled={disabled}
        onCheckedChange={(next) => onChange(next)}
      />
      {children && <label htmlFor={id}>{children}</label>}
    </span>
  )
}
