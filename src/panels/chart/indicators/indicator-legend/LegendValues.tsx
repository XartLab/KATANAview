// SPDX-License-Identifier: AGPL-3.0-only
import type { ReactNode } from 'react'

/**
 * 图例一行里随宽度收缩的那一段（开高低收涨跌量、指标各线的值）：写不下就在行尾截成省略号，后面的先没。
 * 照 TradingView：窄图上图例保持单行，「Wrap Text」才把它展开成多行（2026-10-14 读自其博客「The New Chart Legend Redesign」，
 * 窄图上具体怎么截「待核对」）。鼠标悬停时，被截掉了就用浏览器的提示给出全文。
 */
export function LegendValues({ children }: { children: ReactNode }) {
  return (
    <span
      className="kc-legend-vals"
      onMouseEnter={(event) => {
        const box = event.currentTarget
        box.title = box.scrollWidth > box.clientWidth ? (box.textContent ?? '') : ''
      }}
    >
      {children}
    </span>
  )
}
