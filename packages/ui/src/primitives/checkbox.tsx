// SPDX-License-Identifier: MIT
// 起步代码取自 shadcn/ui（https://ui.shadcn.com ，MIT，Copyright (c) 2023 shadcn），2026-11-11 用 `shadcn add` 生成（#1777），行为底座是 Radix；
// 拷进来以后归我们改：样子（尺寸、颜色、动效）按 OpenMarket 实测样式与我们的 token 重写（决策记录 0049）。
import { CheckIcon } from 'lucide-react'
import { Checkbox as CheckboxPrimitive } from 'radix-ui'
import type { ComponentProps } from 'react'
import { cn } from '../lib/cn'
import { focusRing } from '../lib/focus'

// 勾选方块：14 × 14 · 圆角 2 · 1px 线 · 凹进去的底（recess），勾上是强调色实心加描出来的勾（动效在 theme/motion.css）。
// Radix 的勾选有第三种状态 indeterminate，调用方不用就只传 true / false。
function Checkbox({ className, ...props }: ComponentProps<typeof CheckboxPrimitive.Root>) {
  return (
    <CheckboxPrimitive.Root
      data-slot="checkbox"
      className={cn(
        'peer inline-flex size-[14px] shrink-0 cursor-pointer items-center justify-center rounded-xs border border-line-strong bg-surface-0 p-0 text-primary-foreground',
        'shadow-[var(--recess)] transition-colors duration-150',
        'data-[state=checked]:border-brand data-[state=checked]:bg-brand',
        'disabled:cursor-not-allowed disabled:opacity-40',
        'aria-invalid:border-danger',
        focusRing,
        className,
      )}
      {...props}
    >
      <CheckboxPrimitive.Indicator data-slot="checkbox-indicator" className="grid place-content-center text-current">
        <CheckIcon className="size-[11px]" strokeWidth={3} />
      </CheckboxPrimitive.Indicator>
    </CheckboxPrimitive.Root>
  )
}

export { Checkbox }
