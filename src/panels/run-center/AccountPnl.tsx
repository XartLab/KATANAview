// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import type { EngineSnapshot } from '@katanaview/market/wire/engine'
import { EnginePnl } from './EnginePnl'

/** 账户的浮盈合计和不归任何实例的那部分（手工单），按结算币各一行，不换汇。旧引擎不带就不画。 */
export function AccountPnl({ account, now }: { account: EngineSnapshot['account']; now: number }) {
  const { t } = useLingui()
  if (!account.pnl) return null
  if (account.pnl.length === 0) return <p className="kc-run-note">{t`浮动盈亏合计：没有持仓`}</p>
  return (
    <div className="kc-run-note">
      {account.pnl.map((row) => (
        <div key={row.currency}>
          {t`浮动盈亏合计`} {row.currency} <EnginePnl value={row.unrealized} priceTs={row.priceTs} now={now} />
        </div>
      ))}
      {account.unattributed?.map((row) => (
        <div key={row.currency}>
          {t`其中不归任何实例（手工单）`} {row.currency}{' '}
          <EnginePnl value={row.unrealized} priceTs={row.priceTs} now={now} />
        </div>
      ))}
    </div>
  )
}
