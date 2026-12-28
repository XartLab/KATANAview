// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useEffect, useEffectEvent, useRef, useState, type KeyboardEvent } from 'react'
import { parseQtyInput, qtyStepOf, stepQty } from '../trade-qty'
import type { TradeQtyProps } from './trade-bar-contract'

// 买卖块中间的数量（照 TradingView 2026-12 版：两块中间就是一个「0.01」，不带框，点一下改）：平时是字，点了换成输入框，回车或移开存，Esc 不存；
// 滚轮、↑ ↓ 加减一格（qtyStepOf）。存什么由宿主定（图表里是设置 orderQty，买卖块、右键菜单、「+」菜单读同一个值）。

export function TradeQty({ stored, fallback, least, describe, onChange }: TradeQtyProps) {
  const { t } = useLingui()
  // before：开始改之前存的值（Esc 放回去）
  const [editing, setEditing] = useState<{ text: string; before: string } | null>(null)
  const shown = stored || fallback
  const bump = (direction: 1 | -1) => onChange(stepQty(shown, qtyStepOf(shown, least), direction))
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
          {describe ? describe(shown) : shown}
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
            onChange(value)
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter') setEditing(null)
            else if (event.key === 'Escape') {
              event.preventDefault()
              onChange(editing.before === '' ? 0 : Number(editing.before))
              setEditing(null)
            } else keys(event)
          }}
          onBlur={() => setEditing(null)}
        />
      )}
    </span>
  )
}
