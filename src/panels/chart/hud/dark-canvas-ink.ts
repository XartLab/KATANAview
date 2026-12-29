// SPDX-License-Identifier: AGPL-3.0-only
import type { CSSProperties } from 'react'
import { toHexColor } from '../../../styles/css-color'

/**
 * 浅色主题下图上单独设了深底（四格交易写的是 #0f0f0f）：图上读数的字色换成深色窗的字色（--lcd-fg），否则深字压深底看不见（#2734）。
 * 只换读数那几层的正文色变量；主题是深色、底色留空或是浅色都不动。
 */
export function darkCanvasInk(doc: Document, background: unknown): CSSProperties | undefined {
  if (typeof background !== 'string' || background === '') return undefined
  if (doc.defaultView?.getComputedStyle(doc.documentElement).colorScheme !== 'light') return undefined
  const hex = toHexColor(doc, background, '#ffffff')
  if (!hex) return undefined
  const [r, g, b] = [1, 3, 5].map((at) => {
    const c = parseInt(hex.slice(at, at + 2), 16) / 255
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  }) as [number, number, number]
  // 相对亮度 0.18 以下，白字的对比度高过深字（WCAG 公式下两者在 0.18 附近相等）。
  if (0.2126 * r + 0.7152 * g + 0.0722 * b >= 0.18) return undefined
  const soft = 'color-mix(in oklab, var(--lcd-fg) 75%, var(--lcd-bg))'
  return {
    display: 'contents',
    color: 'var(--lcd-fg)',
    '--ink-100': 'var(--lcd-fg)',
    '--color-ink-100': 'var(--lcd-fg)',
    '--ink-200': 'var(--lcd-fg)',
    '--color-ink-200': 'var(--lcd-fg)',
    '--ink-300': soft,
    '--color-ink-300': soft,
  } as CSSProperties
}
