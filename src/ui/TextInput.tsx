// SPDX-License-Identifier: AGPL-3.0-only
import { cn, Input, inputVariants } from '@katana-ui/react'
import type { InputHTMLAttributes } from 'react'

// 组件卡 Controls · 文本框。里面是 @katana-ui/react 的 Input（#1796）；外观照 OpenMarket frame-margin-input，在包里。
// 原来是 ui.css 里的 .k-in 皮肤。.k-in 留作钩子（面板里有按它调的规则，深色主题按它改圆角）。

export function TextInput({
  className,
  size,
  ...props
}: Omit<InputHTMLAttributes<HTMLInputElement>, 'size'> & { size?: 'sm' }) {
  return <Input {...props} size={size} className={`k-in${size ? ` ${size}` : ''}${className ? ` ${className}` : ''}`} />
}

/** 文本框的类名：不是 <input> 组件的地方（多行文本框、菜单里的搜索框）要画成文本框时用。 */
export function inputClass({
  size,
  multiline,
  className,
}: { size?: 'sm'; multiline?: boolean; className?: string } = {}) {
  return cn(inputVariants({ size, multiline }), 'k-in', size, className)
}
