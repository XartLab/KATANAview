// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { cn } from './cn'

describe('cn', () => {
  it('拼类名，假值丢掉', () => {
    expect(cn('a', [].length > 0 && 'b', undefined, ['c', { d: true, e: false }])).toBe('a c d')
  })

  it('后写的 Tailwind 类盖住前面冲突的：调用方传 className 能改件的样子', () => {
    expect(cn('px-3 h-[30px]', 'px-5')).toBe('h-[30px] px-5')
  })

  it('字号档类（k-text-*）互相盖：后写的档赢', () => {
    expect(cn('k-text-data', 'k-text-caption')).toBe('k-text-caption')
  })

  it('字号档类跟 Tailwind 自己的字号、字重互盖，但不碰颜色', () => {
    expect(cn('k-text-data text-ink', 'text-sm')).toBe('text-ink text-sm')
    expect(cn('text-sm font-bold', 'k-text-body')).toBe('k-text-body')
    expect(cn('k-text-data', 'text-ink-2')).toBe('k-text-data text-ink-2')
  })
})
