// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Status banners, dual Buy/Sell submit buttons, fee/notional readout,
 * current position summary, and strategy link for OrderTicketForm.
 */
import { useLingui } from '@lingui/react/macro'
import { useLocalServiceDisconnected } from '../kit/use-service-down'
import { dec, formatPrice, formatQty, type Dec, type Side } from '@katanaview/ledger'
import type { Replay } from '../../connections/sources/replay'
import { Button } from '../../ui/Button'
import { ReplayFeedNote } from '../kit/EstimateBadge'
import type { PositionView } from '../../execution/client'
import { bookTag, otherBooks } from '../kit/order/held-books'
import { FormMessage } from '../ledger-tables/FormMessage'
import { SideButton } from './SideButton'
import type { TicketMessage } from './use-ticket-form-state'

/** Precomputed presentation data for one side button (buy or sell). */
export interface SideButtonSummary {
  readonly side: Side
  readonly main: string
  readonly sub: string
  readonly summary: string
  readonly blocked: string | null
}

/** Props for TicketSubmitFooter. */
export interface TicketSubmitFooterProps {
  readonly plans: readonly string[]
  readonly immediateWarnings?: readonly string[]
  readonly connected: boolean
  readonly locked: boolean
  readonly blocked: string | null
  readonly noPrice: string | null
  readonly isReplay: boolean
  readonly message: TicketMessage | null
  readonly replayNow: Replay | null
  readonly onShowOrders: () => void
  readonly buttons: readonly [SideButtonSummary, SideButtonSummary]
  readonly busy: boolean
  readonly disabled: boolean
  readonly onSubmit: (side: Side) => void
  readonly feeText: string
  readonly notionalText: string | null
  readonly currency: string
  readonly closing: boolean
  readonly position: PositionView | null
  readonly others: readonly PositionView[]
  readonly held: Dec | null
  readonly pnl: Dec | null
  readonly contractSize: string
  readonly qtyPlaces: number | null
  readonly pricePlaces: number | null
  readonly baseName: string
  readonly formatSigned: (value: Dec) => string
  readonly showStrategy: boolean
  readonly onOpenStrategy: () => void
}

/**
 * Renders risk/status banners, feedback alerts, side submission buttons,
 * estimated fee/notional line, held position readout, and strategy shortcut.
 */
export function TicketSubmitFooter({
  plans,
  immediateWarnings = [],
  connected,
  locked,
  blocked,
  noPrice,
  isReplay,
  message,
  replayNow,
  onShowOrders,
  buttons,
  busy,
  disabled,
  onSubmit,
  feeText,
  notionalText,
  currency,
  closing,
  position,
  others,
  held,
  pnl,
  contractSize,
  qtyPlaces,
  pricePlaces,
  baseName,
  formatSigned,
  showStrategy,
  onOpenStrategy,
}: TicketSubmitFooterProps) {
  const { t } = useLingui()
  const serviceDown = useLocalServiceDisconnected()
  return (
    <>
      {plans.map((line) => (
        <p key={line} className="kc-ot-plan" role="status">
          {line}
        </p>
      ))}
      {immediateWarnings.map((warning) => (
        <p key={warning} className="kc-ot-warning" role="alert">
          {warning}
        </p>
      ))}
      {!connected && (
        <p className="kc-ot-locked">
          {serviceDown ? t`本机服务断了，暂时不能下单。` : t`未连接本机服务，不能下单。`}
        </p>
      )}
      {connected && locked && (
        <p className="kc-ot-locked">{t`交易已锁定：开仓、加仓、反手会被拒，只能减仓；先在顶栏解锁。`}</p>
      )}
      {blocked !== null && <p className="kc-ot-locked">{blocked}</p>}
      {blocked === null && noPrice !== null && (
        <p className="kc-ot-locked" role="status">
          {noPrice}
        </p>
      )}
      {isReplay && !message?.bad && <ReplayFeedNote />}
      <div className="kc-ot-gos">
        {message && (
          <div className="kc-ot-feedback">
            <FormMessage
              text={
                message.paused && message.paused === replayNow ? t`${message.text}。回放往前走才会成交` : message.text
              }
              bad={message.bad}
            />
            {!message.bad && (
              <Button size="sm" onClick={onShowOrders}>
                {t`查看委托`}
              </Button>
            )}
          </div>
        )}
        {buttons.map((item) => (
          <SideButton
            key={item.side}
            side={item.side}
            main={item.main}
            sub={item.sub}
            summary={item.summary}
            blocked={disabled ? null : item.blocked}
            busy={busy || disabled}
            onClick={() => onSubmit(item.side)}
          />
        ))}
      </div>
      <p className="kc-ot-fee">
        {t`手续费约 ${feeText}`}
        {closing ? '' : ` · ${t`名义价值约 ${notionalText ?? '—'} ${currency}`}`}
      </p>
      {position && held && (
        <p className="kc-ot-position">
          <span className="kc-ot-label">{t`仓位`}</span> {bookTag(position, others.length > 0)}{' '}
          {held.gt(0) ? t`多` : t`空`} {formatQty(held.abs().times(dec(contractSize)).toFixed(), qtyPlaces)} {baseName}
          {position.avgPrice ? ` @ ${formatPrice(position.avgPrice, pricePlaces)}` : ''}
          {others.length > 0 &&
            ` · ${otherBooks(
              others.map((row) => ({ ...row, qty: dec(row.qty).times(dec(contractSize)).toFixed() })),
              qtyPlaces,
            )}`}
          {pnl && <span className={pnl.gte(0) ? 'is-up' : 'is-down'}> {formatSigned(pnl)}</span>}
        </p>
      )}
      {showStrategy && (
        <button type="button" className="kc-ot-strategy" onClick={onOpenStrategy}>
          {t`挂策略：到运行中心`}
        </button>
      )}
    </>
  )
}
