// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { dec, formatQty, parseDec } from '@katanaview/ledger'
import { Button } from '../../ui/Button'
import { TextInput } from '../../ui/TextInput'
import { usePanelHost } from '../kit/host'
import { ConfirmOrder } from '../kit/order/ConfirmOrder'
import { closeBlocked, noSellableNote, useSpotSellable } from './spot-sellable'
import { requestPositionAction } from './position-action'
import type { PanelContext } from '../kit/types'
import { useInstrumentPlaces } from './use-ledger'
import type { PanelTrading } from './use-panel-trading'

// 盘口梯底下的快捷交易（照 OKX 网页交易页的闪电下单手感，用户 2026-12-18「DOM 梯子、下单面板建议跟 OKX 做结合」）：
// 一排数量预设与数量框；两颗大按钮「市价买入 0.01 BTC」「市价卖出 0.01 BTC」（方向色、写明数量，点前就知道要下什么）；
// 最下一排平仓、撤全部、反手。以前这些在梯子顶上，离点价的手远；顶上只留账户与持仓。
// 交易锁锁着时只灰会加风险的（数量、市价、反手），撤单、平仓照常（网关按风险变化放行，#1702）。

export function QuickTrade({
  ctx,
  symbol,
  base,
  trading,
  more,
}: {
  ctx: PanelContext
  symbol: string
  /** 基础币（BTC）：按钮上的数量单位。 */
  base: string
  trading: PanelTrading
  /** 收成一行的开关（订单簿用，把高度留给档位）：收着只有数量、市价买卖和「更多」。不给就一直全展开。 */
  more?: { open: boolean; label: string; onToggle: () => void }
}) {
  const { t } = useLingui()
  const host = usePanelHost()
  useSelector(host.execution.store, (state) => state.version)
  const places = useInstrumentPlaces()(symbol)
  // 现货、股票不能卖空：能开空的品种与别的账户是 null
  const sellable = useSpotSellable(trading.account?.id, symbol)
  const { account, ready, placeable } = trading
  const { confirming } = trading
  // 确认框跟着下单按钮走：交易条（TradeBar）能收起，放那里收着时就看不见。
  const confirm = confirming && (
    <ConfirmOrder
      side={confirming.side}
      title={confirming.title}
      lines={confirming.lines}
      {...('bulk' in confirming ? { description: confirming.description, confirmLabel: confirming.confirmLabel } : {})}
      onClose={trading.dismiss}
      onConfirm={trading.confirm}
    />
  )
  if (!account) return confirm
  const held =
    host.execution.positions(account.id).find((row) => row.instrument === symbol && !dec(row.qty).isZero()) ?? null
  const scope = { accountId: account.id, instrument: symbol }
  const parsed = parseDec(trading.qty.trim())
  const shown = parsed ? formatQty(parsed.toFixed(), places.qty) : '—'
  const short = more !== undefined && !more.open
  return (
    <div className="kc-dom-quick" data-short={short || undefined} role="group" aria-label={t`快捷交易`}>
      <div className="kc-dom-quick-qty" role="group" aria-label={t`下单数量`}>
        {(short ? [] : trading.presets).map((preset) => (
          <Button
            key={preset.label === 'min' ? t`最小` : preset.label}
            size="sm"
            aria-pressed={trading.qty === preset.qty}
            disabled={!placeable}
            title={preset.qty}
            onClick={() => trading.setQty(preset.qty)}
          >
            {preset.label === 'min' ? t`最小` : preset.label}
          </Button>
        ))}
        <TextInput
          size="sm"
          inputMode="decimal"
          aria-label={t`数量`}
          className="kc-dom-trade-input"
          value={trading.qty}
          disabled={!placeable}
          onChange={(event) => trading.setQty(event.target.value)}
        />
      </div>
      <div className="kc-dom-quick-go">
        <Button
          className="kc-dom-mkt is-buy"
          disabled={!placeable}
          aria-label={t`市价买入 ${shown} ${base}`}
          onClick={() => trading.market('buy')}
        >
          {short ? t`市价买` : t`市价买入 ${shown} ${base}`}
        </Button>
        <Button
          className="kc-dom-mkt is-sell"
          aria-label={t`市价卖出 ${shown} ${base}`}
          disabled={!placeable || sellable?.qty === '0'}
          title={sellable?.blocked ? noSellableNote(sellable.blocked) : undefined}
          onClick={() => trading.market('sell')}
        >
          {short ? t`市价卖` : t`市价卖出 ${shown} ${base}`}
        </Button>
      </div>
      {!short && (
        <div className="kc-dom-quick-acts">
          <Button
            size="sm"
            disabled={!ready || !held || closeBlocked(sellable) !== null}
            title={held ? (closeBlocked(sellable) ?? undefined) : undefined}
            onClick={() => requestPositionAction(host, ctx, scope, 'close')}
          >
            {t`平仓`}
          </Button>
          <Button size="sm" disabled={!ready || trading.marks.length === 0} onClick={trading.cancelAll}>
            {t`撤全部`}
          </Button>
          {sellable === null && (
            <Button
              size="sm"
              disabled={!placeable || !held}
              onClick={() => requestPositionAction(host, ctx, scope, 'reverse')}
            >
              {t`反手`}
            </Button>
          )}
        </div>
      )}
      {more && (
        <Button size="sm" className="kc-dom-quick-more" aria-expanded={more.open} onClick={more.onToggle}>
          {more.label}
        </Button>
      )}
      {confirm}
    </div>
  )
}
