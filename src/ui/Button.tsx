// SPDX-License-Identifier: AGPL-3.0-only
import { Button as ButtonBase, buttonVariants, cn } from '@katana-ui/react'
import type { ButtonHTMLAttributes, Ref } from 'react'

// 组件卡 Controls · 按钮。里面是 @katana-ui/react 的 Button（Radix 底座，#1795）；外观照 OpenMarket action-btn，在包里。
// 原来是 ui.css 里的 .k-btn 皮肤。.k-btn / pri / dan / lnk / sm 留作钩子（面板里有按它们调的规则，测试与深色主题按它们找按钮）。

type Look = { variant?: 'primary' | 'danger' | 'link' | 'ghost'; size?: 'sm' }

const hooks = ({ variant, size }: Look) =>
  ['k-btn', variant === 'primary' ? 'pri' : variant === 'danger' ? 'dan' : variant === 'link' ? 'lnk' : '', size ?? '']
    .filter(Boolean)
    .join(' ')

/** pending：包里的进行中（满 300ms 才出转圈、至少留 500ms，字与宽度不变，不能再按）。 */
export function Button({
  variant,
  size,
  className,
  pending,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & Look & { pending?: boolean; ref?: Ref<HTMLButtonElement> }) {
  return (
    <ButtonBase
      {...props}
      pending={pending}
      variant={variant}
      size={size}
      className={`${hooks({ variant, size })}${className ? ` ${className}` : ''}`}
    />
  )
}

/** 按钮的类名：不是 <button> 的地方（菜单触发器、弹层的关闭、包着文件输入的 label）要画成按钮时用。 */
export function buttonClass(look: Look & { className?: string } = {}) {
  return cn(buttonVariants({ variant: look.variant, size: look.size }), hooks(look), look.className)
}
