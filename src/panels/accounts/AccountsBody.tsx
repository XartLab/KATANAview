// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useMemo } from 'react'
import type { Ledger } from '@katanaview/ledger'
import { DataTable } from '../kit/table/DataTable'
import type { PanelContext } from '../kit/types'
import { LedgerFrame } from '../ledger-tables/LedgerFrame'
import { NoAccounts } from '../ledger-tables/NoAccounts'
import { blankEntries } from '../ledger-tables/ledger-tools'
import { accountRows, readAccounts, readPositions, readSpecs, readSummaries } from '../ledger-tables/ledger-view'
import { useLedgerRead, useLedgerState, useOwnQuote, usePrices } from '../ledger-tables/use-ledger'
import { accountColumns } from './accounts-columns'

// 账户表（目录「表格」组的「账户」，#237）：每个台账账户一行，余额、已平 / 浮动盈亏、手续费都从成交算（ledger/derive.ts）。
// 隐私开关（工具条的眼睛）遮住金额。浮动盈亏要实时价：有行情才算，没有写「—」。

const readBundle = (ledger: Ledger) => ({
  accounts: readAccounts(ledger),
  summaries: readSummaries(ledger),
  positions: readPositions(ledger),
  specs: readSpecs(ledger),
})

export function AccountsBody({ ctx }: { ctx: PanelContext }) {
  const { t } = useLingui()
  const bundle = useLedgerRead(readBundle)
  const state = useLedgerState()
  const prices = usePrices(useMemo(() => [...new Set(bundle.positions.map((p) => p.instrument))], [bundle.positions]))
  const ownQuote = useOwnQuote()
  const privacy = ctx.settings.privacy === true
  const rows = useMemo(
    () => accountRows({ ...bundle, prices, ownQuote, state, privacy }),
    [bundle, prices, ownQuote, state, privacy],
  )
  return (
    <LedgerFrame
      ctx={ctx}
      strip
      notes={rows
        .filter((row) => row.hedge && !row.archived)
        .map((row) => (
          <p key={row.id} className="kc-lt-note" role="status">
            {t`${row.name}：对冲持仓模式暂不对账，持仓以交易所为准`}
          </p>
        ))}
    >
      {rows.length === 0 ? (
        <NoAccounts ctx={ctx} />
      ) : (
        <DataTable
          ctx={ctx}
          columns={accountColumns}
          rows={rows}
          rowId={(row) => row.id}
          label={t`账户表`}
          exportName="accounts"
          rowClass={(row) => (row.archived ? 'is-ended' : undefined)}
          panelMenu={() => blankEntries(ctx)}
        />
      )}
    </LedgerFrame>
  )
}
