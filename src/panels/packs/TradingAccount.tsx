// SPDX-License-Identifier: AGPL-3.0-only
import { AccountsBody } from '../accounts/AccountsBody'
import { accountsSpec } from '../accounts/spec'
import { journalSpec } from '../journal/spec'
import type { PanelContext } from '../kit/types'

const Journal = journalSpec.Body

/** 账户与日志共享一个面板实例。未手选时也把账户面板实际展示的账户交给日志。 */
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
    />
  )
}
