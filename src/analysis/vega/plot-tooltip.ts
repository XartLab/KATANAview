// SPDX-License-Identifier: AGPL-3.0-only

// Plot 的悬停提示（#1029）：不用 Vega 自带的（浏览器 title），用 @katana-ui/react 的 Tooltip 件的外观类（tooltipContentClass，照 OpenMarket q-tooltip）。
// 规格里的 tooltip 编码（数组，每项 { field, title, format }）经 Vega-Lite 变成 { 标题: 已按 format 写好的文字 }，
// 这里只负责摆出来：一行一个字段，标题在左、值在右；没格式化的数按有效数字写。
// 提示挂在图的容器里，位置跟着指针，靠右、靠下放不下时翻到另一侧；离开标记就收起。

import { cn, tooltipContentClass } from '@katana-ui/react'

type TooltipValue = Record<string, unknown>

const isRecord = (value: unknown): value is TooltipValue =>
  typeof value === 'object' && value !== null && !Array.isArray(value) && !(value instanceof Date)

function cell(value: unknown): string {
  if (typeof value === 'number')
    return Number.isFinite(value) ? value.toLocaleString('en-US', { maximumSignificantDigits: 6 }) : '—'
  if (value === null || value === undefined) return '—'
  if (value instanceof Date) return value.toISOString()
  return typeof value === 'string' ? value : JSON.stringify(value)
}

/** 提示里的行：[标题, 值]。 */
export function tooltipRows(value: unknown): [string, string][] {
  if (!isRecord(value)) return value === null || value === undefined ? [] : [['', cell(value)]]
  return Object.entries(value).map(([title, item]) => [title, cell(item)])
}

type Handler = (handler: unknown, event: MouseEvent | null, item: unknown, value: unknown) => void

const GAP = 12

export function createTooltip(host: HTMLElement): { handler: Handler; dispose: () => void } {
  let tip: HTMLDivElement | null = null
  const hide = () => {
    tip?.remove()
    tip = null
  }
  const handler: Handler = (_handler, event, _item, value) => {
    const rows = tooltipRows(value)
    if (!event || rows.length === 0) {
      hide()
      return
    }
    if (!tip) {
      tip = host.ownerDocument.createElement('div')
      tip.className = cn(tooltipContentClass, 'k-tip kc-an-tip')
      tip.setAttribute('role', 'tooltip')
      host.append(tip)
    }
    tip.replaceChildren(
      ...rows.map(([title, text]) => {
        const row = host.ownerDocument.createElement('div')
        row.className = 'kc-an-tip-row'
        if (title) {
          const key = host.ownerDocument.createElement('span')
          key.className = 'kc-an-tip-key'
          key.textContent = title
          row.append(key)
        }
        const val = host.ownerDocument.createElement('span')
        val.className = 'kc-an-tip-value'
        val.textContent = text
        row.append(val)
        return row
      }),
    )
    const box = host.getBoundingClientRect()
    const x = event.clientX - box.left
    const y = event.clientY - box.top
    const width = tip.offsetWidth
    const height = tip.offsetHeight
    const left = x + GAP + width > box.width ? x - GAP - width : x + GAP
    const top = y + GAP + height > box.height ? y - GAP - height : y + GAP
    tip.style.left = `${Math.max(0, left)}px`
    tip.style.top = `${Math.max(0, top)}px`
  }
  return { handler, dispose: hide }
}
