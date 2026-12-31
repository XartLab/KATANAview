// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { dec, formatMoneyAmount, formatPrice, formatQty } from '@katanaview/ledger'
import { PnlText } from '@katana-ui/react/quant'
import { Button } from '../../ui/Button'
import { exitOptions, NO_EXITS } from './panel-exits'
import { Select } from '../../ui/Select'
import { ConfirmOrder } from '../kit/order/ConfirmOrder'
import { usePanelHost } from '../kit/host'
import { bookTag, heldBooks, otherBooks } from '../kit/order/held-books'
import { useTradeNote } from '../kit/order/trade-note'
import type { PanelContext } from '../kit/types'
import { useInstrumentPlaces } from './use-ledger'
import type { PanelTrading } from './use-panel-trading'

// 盘口顶部的交易条（#1700）：当前持仓（数量、均价、浮动盈亏）与选中账户、不能下单的原因、点价下单的结果提示与确认框。
// 数量预设、市价买卖、平仓 / 撤全部 / 反手挪到了梯子底下（QuickTrade，照 OKX 的闪电下单，2026-12-18）。
// 没有账户的给「连接交易账户」入口，盘口照常看盘。下单、撤单、平仓都经 host.execution，这里不碰台账。
// 单独成一个组件：它订阅最新价（持仓盈亏要跟着走），盘口梯不订阅。

export function TradeBar({
  ctx,
  symbol,
  trading,
  positionOnly,
}: {
  ctx: PanelContext
  symbol: string
  trading: PanelTrading
  positionOnly: boolean
}) {
  const { t } = useLingui()
  const host = usePanelHost()
  useSelector(host.execution.store, (state) => state.quoteVersion)
  useSelector(host.execution.store, (state) => state.version)
  const places = useInstrumentPlaces()(symbol)
  const note = useTradeNote(ctx.instance.id)
  const { account } = trading
  const [position = null, ...others] = account ? heldBooks(host.execution, account.id, symbol) : []
  const held = position ? dec(position.qty) : null
  const pnl = position?.unrealized ? dec(position.unrealized.amount) : null
  if (positionOnly && !position) return null
  return (
    <div className="kc-dom-trade" role="group" aria-label={t`盘口交易`}>
      <div className="kc-dom-trade-row">
        <span className="kc-dom-trade-position" role="status" aria-label={t`当前持仓`}>
          {held && position ? (
            <>
              {bookTag(position, others.length > 0)} {held.gt(0) ? t`多` : t`空`}{' '}
              {formatQty(held.abs().toFixed(), places.qty)}
              {position.avgPrice ? ` @ ${formatPrice(position.avgPrice, places.price)}` : ''}
              {others.length > 0 && ` · ${otherBooks(others, places.qty)}`}
              {pnl && position.unrealized && (
                <PnlText value={pnl.toString()}>
                  {' '}
                  {pnl.gt(0) ? '+' : pnl.lt(0) ? '−' : ''}
                  {formatMoneyAmount(pnl.abs().toFixed(), position.unrealized.currency)} {position.unrealized.currency}
                </PnlText>
              )}
            </>
          ) : (
            t`无持仓`
          )}
        </span>
        {!positionOnly && trading.choices.length > (account ? 1 : 0) && (
          <Select
            label={t`下单账户`}
            value={account?.id ?? ''}
            options={[
              ...(account
                ? []
                : [['', trading.hold?.why === 'offline' ? trading.hold.account.name : t`选择账户`] as const]),
              ...trading.choices.map((item) => [item.id, item.name] as const),
            ]}
            onValue={(id) => id && trading.pickAccount(id)}
          />
        )}
        {!positionOnly && account && (
          <Select
            label={t`随单止盈止损`}
            value={String(ctx.settings.exitTemplate ?? NO_EXITS)}
            options={exitOptions()}
            onValue={(value) => ctx.dispatch({ type: 'set', key: 'exitTemplate', value })}
          />
        )}
      </div>
      {!positionOnly && trading.reason !== null && (
        <p className="kc-dom-trade-hint" role="status">
          {trading.reason}
          {!account && !trading.hold && (
            <Button
              size="sm"
              variant="primary"
              onClick={() => ctx.openDialog({ type: 'connections', page: 'connections', add: {} })}
            >
              {t`连接交易账户`}
            </Button>
          )}
        </p>
      )}
      {!positionOnly && note && (
        <p className="kc-dom-trade-hint is-bad" role="alert">
          {note.text}
        </p>
      )}
      {!positionOnly && trading.confirming && (
        <ConfirmOrder
          side={trading.confirming.side}
          title={trading.confirming.title}
          lines={trading.confirming.lines}
          {...('bulk' in trading.confirming
            ? { description: trading.confirming.description, confirmLabel: trading.confirming.confirmLabel }
            : {})}
          onClose={trading.dismiss}
          onConfirm={trading.confirm}
        />
      )}
    </div>
  )
}
