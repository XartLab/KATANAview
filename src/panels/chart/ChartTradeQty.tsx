// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useEffect, useEffectEvent, useRef, useState, type KeyboardEvent } from 'react'
import { appQtyStep } from '../../execution/replay-hints'
import type { PanelContext } from '../kit/types'
import { set } from './shared'
import { parseQtyInput, stepQty } from './trade-qty'

// 买卖块中间的数量（照 TradingView 2026-12 版：两块中间就是一个「0.01」，不带框，点一下改）：平时是字，点了换成输入框，回车或移开存，Esc 不存；
// 滚轮、↑ ↓ 加减一格（一格是品种的数量步长，不知道就按数量自己的最后一位小数）。存的还是设置 orderQty（0 = 用品种的默认数量），
// 买卖块、右键菜单、「+」菜单读的是同一个值。

/**
 * 一格多大：现在这个数的最后一位（0.01 → 0.01，整数是 1），不小于品种的数量步长。只按步长走的话，0.01 在步长 0.00001 的币上
 * 滚一下是 0.01001，滚不动（2026-12-18 走查）。
 */
const stepOf = (instrument: string, shown: string) => {
  const digit = shown.includes('.') ? `0.${'0'.repeat(shown.split('.')[1].length - 1)}1` : '1'
  const least = appQtyStep(instrument)
  return least !== null && Number(least) > Number(digit) ? least : digit
}

export function ChartTradeQty({
  ctx,
  fallback,
  instrument,
}: {
  ctx: PanelContext
  fallback: string
  instrument: string
}) {
  const { t } = useLingui()
  // before：开始改之前存的值（Esc 放回去）
  const [editing, setEditing] = useState<{ text: string; before: string } | null>(null)
  const stored =
    typeof ctx.settings.orderQty === 'number' && ctx.settings.orderQty > 0 ? String(ctx.settings.orderQty) : ''
  const shown = stored || fallback
  const bump = (direction: 1 | -1) => set(ctx, 'orderQty', stepQty(shown, stepOf(instrument, shown), direction))
  const keys = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      event.preventDefault()
      // 输入框里先存敲的字再走一格
      if (editing !== null) setEditing(null)
      bump(event.key === 'ArrowUp' ? 1 : -1)
    }
  }
  // 滚轮在数量上加减，不滚图：React 的滚轮监听是被动的，拦不住，自己挂一个
  const wheel = useRef<HTMLSpanElement>(null)
  const onWheelStep = useEffectEvent((direction: 1 | -1) => bump(direction))
  useEffect(() => {
    const node = wheel.current
    if (!node) return
    const onWheel = (event: WheelEvent) => {
      if (event.deltaY === 0) return
      event.preventDefault()
      event.stopPropagation()
      onWheelStep(event.deltaY < 0 ? 1 : -1)
    }
    node.addEventListener('wheel', onWheel, { passive: false })
    return () => node.removeEventListener('wheel', onWheel)
  }, [])
  const tip = t({ message: '数量：点一下改，滚轮或 ↑ ↓ 加减一格；留空用品种的默认数量', context: 'tooltip' })
  return (
    <span ref={wheel} className="kc-trade-qty">
      {editing === null ? (
        <button
          type="button"
          className="kc-trade-qty-text"
          aria-label={t`数量`}
          title={tip}
          onClick={() => setEditing({ text: stored, before: stored })}
          onKeyDown={keys}
        >
          {shown}
        </button>
      ) : (
        <input
          aria-label={t`数量`}
          title={tip}
          inputMode="decimal"
          placeholder={fallback}
          value={editing.text}
          size={Math.max(3, (editing.text || fallback).length)}
          ref={(node) => node?.focus()}
          onFocus={(event) => event.currentTarget.select()}
          onChange={(event) => {
            const text = event.target.value
            const value = parseQtyInput(text)
            if (value === null) return
            setEditing({ ...editing, text })
            set(ctx, 'orderQty', value)
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter') setEditing(null)
            else if (event.key === 'Escape') {
              event.preventDefault()
              set(ctx, 'orderQty', editing.before === '' ? 0 : Number(editing.before))
              setEditing(null)
            } else keys(event)
          }}
          onBlur={() => setEditing(null)}
        />
      )}
    </span>
  )
}
