// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { dec, formatMoneyAmount, formatPrice, formatQty } from '@katanaview/ledger'
import { PnlText } from '@katana-ui/react/quant'
import { Button } from '../../ui/Button'
import { Select } from '../../ui/Select'
import { TextInput } from '../../ui/TextInput'
import { ConfirmOrder } from '../kit/ConfirmOrder'
import { usePanelHost } from '../kit/host'
import { requestPositionAction } from '../kit/position-action'
import { useTradeNote } from '../kit/trade-note'
import type { PanelContext } from '../kit/types'
import { useInstrumentPlaces } from '../ledger-tables/use-ledger'
import type { DomTrading } from './use-dom-trading'

// 盘口顶部的交易条（#1700，照 ATAS Smart DOM 顶部的数量预设与持仓读数）：数量预设与数量框（按品种记住）、选中账户、
// 当前持仓（数量、均价、浮动盈亏）与「平仓」「撤全部」「反手」，最下面一行市价买 / 市价卖（照 TradingView 新版盘口底部的 Buy Mkt / Sell Mkt，2026-12-17）。不能动时（没账户、没连上）控件灰着、写原因；交易锁锁着时只灰会加风险的（数量、点价、反手），撤单、平仓照常（网关按风险变化放行，#1702）；
// 没有账户的给「连接交易账户」入口，盘口照常看盘。下单、撤单、平仓都经 host.execution，这里不碰台账。
// 单独成一个组件：它订阅最新价（持仓盈亏要跟着走），盘口梯不订阅。

export function DomTradeBar({ ctx, symbol, trading }: { ctx: PanelContext; symbol: string; trading: DomTrading }) {
  const { t } = useLingui()
  const host = usePanelHost()
  useSelector(host.execution.store, (state) => state.quoteVersion)
  useSelector(host.execution.store, (state) => state.version)
  const places = useInstrumentPlaces()(symbol)
  const note = useTradeNote(ctx.instance.id)
  const { account, ready, placeable } = trading
  const position = account
    ? (host.execution.positions(account.id).find((row) => row.instrument === symbol && !dec(row.qty).isZero()) ?? null)
    : null
  const held = position ? dec(position.qty) : null
  const pnl = position?.unrealized ? dec(position.unrealized.amount) : null
  const scope = account ? { accountId: account.id, instrument: symbol } : null
  return (
    <div className="kc-dom-trade" role="group" aria-label={t`盘口交易`}>
      <div className="kc-dom-trade-row">
        <span className="kc-dom-trade-qty" role="group" aria-label={t`下单数量`}>
          {trading.presets.map((preset) => (
            <Button
              key={preset.label}
              size="sm"
              aria-pressed={trading.qty === preset.qty}
              disabled={!placeable}
              title={preset.qty}
              onClick={() => trading.setQty(preset.qty)}
            >
              {preset.label}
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
        </span>
        {trading.choices.length > 1 && account && (
          <Select
            label={t`下单账户`}
            value={account.id}
            options={trading.choices.map((item) => [item.id, item.name] as const)}
            onValue={trading.pickAccount}
          />
        )}
      </div>
      <div className="kc-dom-trade-row">
        <span className="kc-dom-trade-position" role="status" aria-label={t`当前持仓`}>
          {held && position ? (
            <>
              {held.gt(0) ? t`多` : t`空`} {formatQty(held.abs().toFixed(), places.qty)}
              {position.avgPrice ? ` @ ${formatPrice(position.avgPrice, places.price)}` : ''}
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
        <Button
          size="sm"
          disabled={!ready || !held || !scope}
          onClick={() => scope && requestPositionAction(host, ctx, scope, 'close')}
        >
          {t`平仓`}
        </Button>
        <Button size="sm" disabled={!ready || trading.marks.length === 0} onClick={trading.cancelAll}>
          {t`撤全部`}
        </Button>
        <Button
          size="sm"
          disabled={!placeable || !held || !scope}
          onClick={() => scope && requestPositionAction(host, ctx, scope, 'reverse')}
        >
          {t`反手`}
        </Button>
      </div>
      <div className="kc-dom-trade-row kc-dom-mkt-row">
        <Button
          size="sm"
          className="kc-dom-mkt is-buy"
          disabled={!placeable}
          title={t`市价买 ${trading.qty}`}
          onClick={() => trading.market('buy')}
        >
          {t`市价买`}
        </Button>
        <span className="kc-dom-mkt-qty">{trading.qty}</span>
        <Button
          size="sm"
          className="kc-dom-mkt is-sell"
          disabled={!placeable}
          title={t`市价卖 ${trading.qty}`}
          onClick={() => trading.market('sell')}
        >
          {t`市价卖`}
        </Button>
      </div>
      {trading.reason !== null && (
        <p className="kc-dom-trade-hint" role="status">
          {trading.reason}
          {!account && (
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
      {note && (
        <p className="kc-dom-trade-hint is-bad" role="alert">
          {note.text}
        </p>
      )}
      {trading.confirming && (
        <ConfirmOrder
          side={trading.confirming.side}
          title={trading.confirming.title}
          lines={trading.confirming.lines}
          onClose={trading.dismiss}
          onConfirm={trading.confirm}
        />
      )}
    </div>
  )
}
