import { Pencil } from 'lucide-react'
import type { BookRow } from './position-book'

// 行尾的 ✎（保护持仓：设止盈止损）。照 2026-10-17 TradingView Paper Trading 实测：✎ 在 × 左边，打开止盈 / 止损的编辑。
// 止盈止损还没接到仓位簿（#349 后面的 PR）：先把位置占住，灰着，悬停说明；和 SL / TP 两列一样走 Gateway 之后才点得动。

export const PROTECT_OFF = '止盈止损还没接到仓位簿，后面的 PR 接入（要经过唯一的 Execution Gateway 与全局交易锁）'

export function ProtectButton({ row }: { row: BookRow }) {
  if (row.legs.length === 0 || row.kind === 'group') return null
  return (
    <button
      type="button"
      className="kc-pb-close is-off"
      aria-label={`保护持仓：${row.main}`}
      aria-disabled="true"
      title={PROTECT_OFF}
      onClick={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()}
    >
      <Pencil aria-hidden="true" />
    </button>
  )
}
