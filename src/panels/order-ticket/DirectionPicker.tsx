// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import type { Side } from '@katanaview/ledger'

// 方向：卖出 | 买入两块，各写自己的价，中间一小块写价差（照 TradingView 下单面板实看 2026-10-18、新版 2026-12-17：卖出块写买一、买入块写卖一、中间价差）。
// 点一块是选方向，不下单；下单走下面的提交钮。没有盘口（回放、数据源不给盘口、还没到）两块写同一个最新价，价差块不画（#387 自审第 3 条）。
// 颜色跟图上买卖条一样：卖红、买绿（signal 色）。

export function DirectionPicker({
  side,
  onSide,
  sell,
  buy,
  spread,
}: {
  side: Side
  onSide: (side: Side) => void
  /** 卖出块的价（买一，没有盘口是最新价），已经按品种精度格式化；没有价是「—」。 */
  sell: string
  /** 买入块的价（卖一，没有盘口是最新价）。 */
  buy: string
  /** 价差（卖一 − 买一），格式化好；没有盘口是 null。 */
  spread: string | null
}) {
  const { t } = useLingui()
  const block = (value: Side, name: string, price: string) => (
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
      {block('sell', t`卖出`, sell)}
      {spread !== null && (
        <span className="kc-ot-spread" aria-label={t`价差`}>
          {spread}
        </span>
      )}
      {block('buy', t`买入`, buy)}
    </div>
  )
}
