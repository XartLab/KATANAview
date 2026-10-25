// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import type { Side } from '@katanaview/ledger'

// 方向：卖出 | 买入两块，各写自己的价，中间一小块写价差（照 TradingView 下单面板实看 2026-10-18：Sell / Buy 两块带价、中间价差）。
// 点一块是选方向，不下单；下单走下面的提交钮。回放只有一个最新价（没有买一卖一）：两块写同一个价，价差块不画（#387 自审第 3 条）；
// 接上有盘口的账户时再分两个价、加价差。
// 颜色跟图上买卖条一样：卖红、买绿（signal 色）。

export function DirectionPicker({
  side,
  onSide,
  price,
}: {
  side: Side
  onSide: (side: Side) => void
  /** 最新价，已经按品种精度格式化；没有价是「—」。 */
  price: string
}) {
  const { t } = useLingui()
  const block = (value: Side, name: string) => (
    <button
      type="button"
      className={`kc-ot-side is-${value}`}
      aria-pressed={side === value}
      onClick={() => onSide(value)}
    >
      <span className="kc-ot-side-name">{name}</span>
      <span className="kc-ot-side-price">{price}</span>
    </button>
  )
  return (
    <div className="kc-ot-sides" role="group" aria-label={t`方向`}>
      {block('sell', t`卖出`)}
      {block('buy', t`买入`)}
    </div>
  )
}
