// SPDX-License-Identifier: AGPL-3.0-only
import { AccountsBody } from '../accounts/AccountsBody'
import { accountsSpec } from '../accounts/spec'
import { journalSpec } from '../journal/spec'
import { lossLimitsSpec } from '../loss-limits/spec'
import type { PanelContext } from '../kit/types'

const Journal = journalSpec.Body
const RiskManager = lossLimitsSpec.Body

/** 日志和风险管理跟随面板实际展示的账户，未手选时也只查这一个账户。 */
export function TradingAccount({ ctx }: { ctx: PanelContext }) {
  return (
    <AccountsBody
      ctx={{ ...ctx, spec: accountsSpec }}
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
