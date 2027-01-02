// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Funds readout, conditional stop-trigger input, and limit/stop-limit price inputs
 * for OrderTicketForm.
 */
import { useLingui } from '@lingui/react/macro'
import { dec, formatMoneyAmount, formatQty, type Dec, type OrderType } from '@katanaview/ledger'
import { textOf } from '../../i18n/text'
import { Checkbox } from '../../ui/Checkbox'
import type { TopOfBook } from '../kit/order/order-ticket-offset'
import { needsPrice, needsStop, tabOf } from '../kit/order/order-ticket-model'
import { PricePicks } from './PricePicks'
import { StepField } from './StepField'
import { PRICE_PICKS, type BboMode, type PricePick } from './ticket-actions'
import type { TicketPrices } from './use-ticket-form-state'

/** Props for TicketFundsAndPriceSection. */
export interface TicketFundsAndPriceSectionProps {
  readonly showFunds: boolean
  readonly closing: boolean
  readonly margin: boolean
  readonly coins: string | null
  readonly available: string | null
  readonly currency: string
  readonly baseName: string
  readonly contractSize: string
  readonly qtyPlaces: number | null
  readonly buyCanClose: Dec
  readonly sellCanClose: Dec
  readonly buyMaxOpen: Dec | null
  readonly sellMaxOpen: Dec | null
  readonly type: OrderType
  readonly onType: (type: string) => void
  readonly last: string | null
  readonly prices: TicketPrices
  readonly byTicks: Readonly<Partial<Record<keyof TicketPrices, boolean>>>
  readonly bbo: BboMode | null
  readonly book: TopOfBook | null
  readonly midpoint: string | null
  readonly showPricePicks: boolean
  readonly bboBuyPlaceholder: string
  readonly bboSellPlaceholder: string
  readonly stepOf: (key: keyof TicketPrices) => string
  readonly readout: (key: keyof TicketPrices) => string | null
  readonly linkedPriceText?: string | null
  readonly onHoverPrice?: (price: number | null) => void
  readonly onPrice: (key: keyof TicketPrices) => (value: string) => void
  readonly onFlip: (key: keyof TicketPrices) => () => void
  readonly onPick: (choice: PricePick) => void
}

function formatMax(contracts: Dec | null, contractSize: string, places: number | null): string {
  return contracts ? formatQty(contracts.times(dec(contractSize)).toFixed(), places) : '—'
}

/**
 * Renders available funds / max open-close capacity, conditional trigger price,
 * market-on-trigger toggle, and limit price + BBO/midpoint quick picks.
 */
export function TicketFundsAndPriceSection({
  showFunds,
  closing,
  margin,
  coins,
  available,
  currency,
  baseName,
  contractSize,
  qtyPlaces,
  buyCanClose,
  sellCanClose,
  buyMaxOpen,
  sellMaxOpen,
  type,
  onType,
  last,
  prices,
  byTicks,
  bbo,
  book,
  midpoint,
  showPricePicks,
  bboBuyPlaceholder,
  bboSellPlaceholder,
  stepOf,
  readout,
  linkedPriceText = null,
  onHoverPrice,
  onPrice,
  onFlip,
  onPick,
}: TicketFundsAndPriceSectionProps) {
  const { t } = useLingui()
  const publishField = (key: keyof TicketPrices) => {
    if (!onHoverPrice || byTicks[key]) return
    const raw = prices[key] || last || ''
    const num = Number(raw)
    if (raw.trim() !== '' && Number.isFinite(num)) onHoverPrice(num)
  }
  return (
    <>
      {(closing || showFunds) && (
        <dl className="kc-ot-reads">
          {coins !== null && (
            <div>
              <dt>{t`可卖`}</dt>
              <dd>{`${formatQty(coins, qtyPlaces)} ${baseName}`}</dd>
            </div>
          )}
          <div>
            <dt>{t`可用`}</dt>
            <dd>{available ? `${formatMoneyAmount(available, currency)} ${currency}` : '—'}</dd>
          </div>
          {closing ? (
            <>
              <div>
                <dt>{t`可平多`}</dt>
                <dd>{formatQty(sellCanClose.times(dec(contractSize)).toFixed(), qtyPlaces)}</dd>
              </div>
              <div>
                <dt>{t`可平空`}</dt>
                <dd>{formatQty(buyCanClose.times(dec(contractSize)).toFixed(), qtyPlaces)}</dd>
              </div>
            </>
          ) : (
            margin && (
              <>
                <div>
                  <dt>{t`可开多`}</dt>
                  <dd>{formatMax(buyMaxOpen, contractSize, qtyPlaces)}</dd>
                </div>
                <div>
                  <dt>{t`可开空`}</dt>
                  <dd>{formatMax(sellMaxOpen, contractSize, qtyPlaces)}</dd>
                </div>
              </>
            )
          )}
        </dl>
      )}
      {needsStop(type) && (
        <div
          className="kc-ot-block"
          onPointerEnter={() => publishField('stopPrice')}
          onPointerLeave={() => onHoverPrice?.(null)}
        >
          <span className="kc-ot-label">
            {t`计划委托`} · {t`触发价（按最新价）`}
          </span>
          <StepField
            label={t`触发价`}
            value={prices.stopPrice}
            onValue={onPrice('stopPrice')}
            step={stepOf('stopPrice')}
            base={byTicks.stopPrice ? '0' : last}
            placeholder={byTicks.stopPrice ? t`跳数` : (last ?? '')}
            readout={readout('stopPrice')}
            onFlip={onFlip('stopPrice')}
          />
        </div>
      )}
      {tabOf(type) === 'conditional' && (
        <Checkbox checked={type === 'stop'} onChange={(on) => onType(on ? 'stop' : 'stop_limit')}>
          {t`触发后按市价成交`}
        </Checkbox>
      )}
      {!needsPrice(type) && linkedPriceText !== null && (
        <div className="kc-ot-price-head">
          <span className="kc-ot-hovered" data-slot="ticket-hovered-price">
            {t`悬停`} {linkedPriceText}
          </span>
        </div>
      )}
      {needsPrice(type) && (
        <div
          className="kc-ot-block"
          onPointerEnter={() => publishField('price')}
          onPointerLeave={() => onHoverPrice?.(null)}
        >
          <div className="kc-ot-price-head">
            <span className="kc-ot-label">{type === 'stop_limit' ? t`委托价` : t`价格`}</span>
            {linkedPriceText !== null && (
              <span className="kc-ot-hovered" data-slot="ticket-hovered-price">
                {t`悬停`} {linkedPriceText}
              </span>
            )}
            {(showPricePicks || (type === 'limit' && bbo)) && (
              <PricePicks
                active={type === 'limit' ? bbo : null}
                book={type === 'limit' && (book !== null || bbo !== null)}
                last={last}
                topOfBook={book}
                midpoint={midpoint}
                onHoverPrice={onHoverPrice}
                onPick={onPick}
              />
            )}
          </div>
          <StepField
            label={type === 'stop_limit' ? t`委托价` : t`价格`}
            value={prices.price}
            onValue={onPrice('price')}
            step={stepOf('price')}
            base={byTicks.price ? '0' : last}
            placeholder={
              bbo && type === 'limit'
                ? t`${textOf(PRICE_PICKS.find(([id]) => id === bbo)![1])}：${bboBuyPlaceholder} · ${bboSellPlaceholder}`
                : byTicks.price
                  ? t`跳数`
                  : (last ?? '')
            }
            readout={readout('price')}
            onFlip={onFlip('price')}
          />
        </div>
      )}
    </>
  )
}
