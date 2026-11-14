// SPDX-License-Identifier: AGPL-3.0-only AND MIT
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
  MenuItemLabel,
} from '@katana-ui/react'
// 照 opentrader（Copyright (c) 2026 OpenTrader contributors，MIT，全文见 THIRD_PARTY_NOTICES.md）src/window/drawings/DrawingStylePopovers.tsx（WidthPopover、FontSizePopover、StylePopover 的共同结构），取自 28b5ede（2026-10-22）。
// 改写：OpenTrader 三个弹层都是「一列单选行，点一行就选中并关上」，这里合成一个，外观用我们的菜单（k-pop），触发件由调用方给。

import type { ReactNode } from 'react'

export type RadioMenuOption<T extends string | number> = {
  value: T
  label: string
  /** 行首的预览（线宽的粗细条、线型的线）。 */
  preview?: ReactNode
}

export function RadioMenu<T extends string | number>({
  value,
  options,
  onPick,
  label,
  className,
  children,
}: {
  /** 现在选的；多个对象的值不一致（mixed）时给 null，哪一行都不打勾。 */
  value: T | null
  options: readonly RadioMenuOption<T>[]
  onPick: (value: T) => void
  /** 触发件的名字，也是菜单的名字。 */
  label: string
  className?: string
  /** 触发件里画什么。 */
  children: ReactNode
}) {
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger className={className ?? 'kc-rail-tool'} aria-label={label} title={label}>
        {children}
      </DropdownMenuTrigger>
      <DropdownMenuContent side="bottom" align="start" sideOffset={4} aria-label={label}>
        <DropdownMenuRadioGroup
          value={value === null ? '' : String(value)}
          onValueChange={(next) => onPick(options.find((o) => String(o.value) === next)!.value)}
        >
          {options.map((option) => (
            <DropdownMenuRadioItem key={option.value} value={String(option.value)}>
              <MenuItemLabel>
                {option.preview}
                {option.label}
              </MenuItemLabel>
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
