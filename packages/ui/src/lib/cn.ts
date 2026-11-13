// SPDX-License-Identifier: AGPL-3.0-only
// 取自 shadcn/ui 的 lib/utils（https://ui.shadcn.com ，MIT，Copyright (c) 2023 shadcn）的 cn，加了我们自己的字号档类。
import { clsx, type ClassValue } from 'clsx'
import { extendTailwindMerge } from 'tailwind-merge'

/** 字号档类（theme/theme.css 的 @utility k-text-*）：`font` 简写，一个类同时定字重、字号、行高、字体族。 */
const TEXT_TIERS = ['title', 'body', 'data', 'caption', 'micro']

const merge = extendTailwindMerge<'text-tier'>({
  extend: {
    classGroups: { 'text-tier': [{ 'k-text': TEXT_TIERS }] },
    // 档类和 Tailwind 自己的字号、字重、行高、字距互相盖：后写的赢。
    conflictingClassGroups: {
      'text-tier': ['font-size', 'font-weight', 'leading', 'tracking'],
      'font-size': ['text-tier'],
      'font-weight': ['text-tier'],
      leading: ['text-tier'],
    },
  },
})

/** 拼类名，后写的 Tailwind 类盖住前面冲突的（调用方传 className 能改样式）。 */
export const cn = (...inputs: ClassValue[]): string => merge(clsx(inputs))
