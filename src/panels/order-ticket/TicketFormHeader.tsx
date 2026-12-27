// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Header and account-selection bar for OrderTicketForm.
 */
import { useLingui } from '@lingui/react/macro'
import type { Account } from '@katanaview/ledger'
import type { MarginSettingView } from '@katanaview/market/wire/trading'
import { Button } from '../../ui/Button'
import { Select } from '../../ui/Select'
import { FillBasisBadge } from '../kit/EstimateBadge'
import { AccountModeTag } from './AccountModeTag'

/** Props for TicketFormHeader. */
export interface TicketFormHeaderProps {
  readonly code: string
  readonly distinctSymbol: boolean
  readonly account: Account
  readonly setting: MarginSettingView | null
  readonly onOpenLeverage: () => void
}

/**
 * Renders symbol, account name, replay fidelity badge, account mode tag,
 * and cross/isolated + leverage controls.
 */
export function TicketFormHeader({
  code,
  distinctSymbol,
  account,
  setting,
  onOpenLeverage,
}: TicketFormHeaderProps) {
  const { t } = useLingui()
  return (
    <header className="kc-ot-top">
      <div className="kc-ot-id">
        <span className="kc-ot-symbol" data-distinct={distinctSymbol || undefined}>
          {code}
        </span>
        <span className="kc-ot-account">
          {account.name}
          {account.replay && (
            <>
              {' '}
              <FillBasisBadge estimated={account.replay.fidelity === 'bar'} />
            </>
          )}
        </span>
      </div>
      <AccountModeTag source={account.source} />
      {setting && (
        <span className="kc-ot-leverage">
          <button type="button" title={t`改保证金模式`} onClick={onOpenLeverage}>
            {setting.mode === 'cross' ? t`全仓` : t`逐仓`}
          </button>
          {!account.external && (
            <button type="button" title={t`改杠杆`} onClick={onOpenLeverage}>
              {setting.leverage}x
            </button>
          )}
        </span>
      )}
    </header>
  )
}

/** Props for TicketAccountBar. */
export interface TicketAccountBarProps {
  readonly accountId: string
  readonly choices: readonly Account[]
  readonly onSelectAccount: (accountId: string) => void
  readonly openMarket: 'crypto' | null
  readonly onOpenPaperMarket: (market: 'crypto') => void
}

/**
 * Renders optional account switcher dropdown and missing-paper-account CTA.
 */
export function TicketAccountBar({
  accountId,
  choices,
  onSelectAccount,
  openMarket,
  onOpenPaperMarket,
}: TicketAccountBarProps) {
  const { t } = useLingui()
  return (
    <>
      {choices.length > 1 && (
        <div className="kc-ot-block">
          <span className="kc-ot-label">{t`账户`}</span>
          <Select
            label={t`下单账户`}
            value={accountId}
            options={choices.map((item) => [item.id, item.name] as const)}
            onValue={onSelectAccount}
          />
        </div>
      )}
      {openMarket && (
        <Button onClick={() => onOpenPaperMarket(openMarket)}>{t`开加密模拟盘账户`}</Button>
      )}
    </>
  )
}
