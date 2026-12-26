// SPDX-License-Identifier: AGPL-3.0-only
import { createElement } from 'react'
import { themeIconOf } from './theme-icon'

/** 题材的图标。装饰性的：名字才是读屏要读的。 */
export const ThemeIcon = ({ name, size = 14 }: { name: string; size?: number }) =>
  createElement(themeIconOf(name), { size, strokeWidth: 1.6, 'aria-hidden': true })
