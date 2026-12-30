// SPDX-License-Identifier: AGPL-3.0-only
import { lazy } from 'react'
import { AccountsBody } from '../accounts/AccountsBody'
import { accountsSpec } from '../accounts/spec'
import { journalSpec } from '../journal/spec'
import { lossLimitsSpec } from '../loss-limits/spec'
import type { PanelContext } from '../kit/types'
import { resolveColumns } from '../kit/config'
import { embeddedBookContext } from '../positions/embedded-book'

const Journal = journalSpec.Body
const RiskManager = lossLimitsSpec.Body
const PositionBook = lazy(async () => ({ default: (await import('../positions/PositionsBody')).PositionsBody }))

/** 日志和风险管理跟随面板实际展示的账户，未手选时也只查这一个账户。 */
export function TradingAccount({ ctx }: { ctx: PanelContext }) {
  return (
    <AccountsBody
      ctx={{ ...ctx, spec: accountsSpec }}
      book={(picker, tableButton) => (
        <PositionBook
          lead={picker}
          tail={tableButton}
          ctx={embeddedBookContext(
            ctx,
            resolveColumns(ctx.spec.columns, ctx.instance.config.columns).map((column) => column.id),
          )}
        />
      )}
      journal={(account) => (
        <Journal
          key={account}
          ctx={{ ...ctx, settings: { ...ctx.settings, account, navAccount: account, source: '' } }}
        />
      )}
      risk={(account) => <RiskManager key={account} ctx={{ ...ctx, settings: { ...ctx.settings, account } }} />}
    />
  )
}
