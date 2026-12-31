// SPDX-License-Identifier: AGPL-3.0-only
import { tableCsv } from '@katana-ui/react/blocks'
import { plural } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import { useMemo, useState, type ReactNode } from 'react'
import { formatMoneyAmount } from '@katanaview/ledger'
import { textOptions } from '../../i18n/text'
import { formatDateTime, formatTimeOrDateTime } from '../../time/format'
import { useDisplayZone } from '../../time/use-display-zone'
import { Button } from '../../ui/Button'
import { Segmented } from '../../ui/Segmented'
import { downloadText } from '../kit/download'
import { usePanelHost } from '../kit/host'
import { DataTable } from '../kit/table/DataTable'
import type { PanelContext } from '../kit/types'
import { BOOK_SCOPES, scopeOf, type BookScope } from '../ledger-tables/book-overview'
import { buildBook } from '../ledger-tables/position-book'
import { useMarginViews } from '../ledger-tables/use-margin-account'
import { BookNotes } from '../ledger-tables/BookNotes'
import { useBookOverview } from '../ledger-tables/use-book-overview'
import { buildFunds, fundsCsvRows, openRows, type FundsRow } from '../ledger-tables/funds'
import { fundsColumns, fundsColumnSpecs, lineNote, placeName, type FundsTableRow } from './funds-columns'

/** 钱在哪个交易所、可用多少、保证金还剩多少余量，可导出（#3528）。only 给了就只看那一组（账户页里跟着账户走）。 */
export function FundsView({
  ctx,
  only,
  lead,
  tail,
}: {
  ctx: PanelContext
  only?: BookScope
  lead?: ReactNode
  tail?: ReactNode
}) {
  const { t } = useLingui()
  const zone = useDisplayZone()
  const host = usePanelHost()
  const { input, scope, scopes, ratesOf, summaries } = useBookOverview(only ?? ctx.settings.scope, undefined)
  const margins = useMarginViews(host.execution, input.accounts, summaries)
  const funds = useMemo(
    () =>
      buildFunds({
        accounts: input.accounts.filter((account) => account.archivedAt === null && scopeOf(account) === scope),
        summaries,
        margins,
        leaves: buildBook(input, 'account', margins).leaves,
        ratesOf,
      }),
    [input, scope, summaries, margins, ratesOf],
  )
  const [picked, setPicked] = useState<ReadonlyMap<string, boolean>>(new Map())
  const isOpen = (row: FundsRow) => picked.get(row.id) ?? row.kind === 'venue'
  const { currency, total, accounts } = funds
  const stoppedText = (at: number | null) =>
    at === null ? null : t`数字停在 ${formatTimeOrDateTime(at, undefined, zone)}`
  const rows = openRows(funds.rows, isOpen).map((row): FundsTableRow => ({
    ...row,
    currency,
    expanded: isOpen(row),
    stoppedText: stoppedText(row.stoppedAt),
  }))
  const counted = accounts.filter((row) => row.value !== null).length
  const save = () => {
    // 本机算的账户没有报来的时刻，写导出这一刻
    const now = Date.now()
    downloadText(
      tableCsv(
        [
          t`交易所`,
          t`账户`,
          t`币种`,
          t`权益`,
          t`可用`,
          t`冻结`,
          t`折合（${currency}）`,
          t`可用折合（${currency}）`,
          t`账户保证金余量（%）`,
          t`数字的时刻`,
          t`说明`,
        ],
        fundsCsvRows(funds, {
          venue: placeName,
          time: (at) => formatDateTime(at ?? now, zone),
          note: (row) => lineNote(row, stoppedText(row.equity.stoppedAt)),
        }),
      ),
      `funds-${scope}.csv`,
    )
  }
  return (
    <section className="kc-fd" aria-label={t`钱在哪`}>
      <header className="kc-bo">
        <div className="kc-bo-head">
          {lead}
          {!only && scopes.length > 1 && (
            <Segmented
              size="sm"
              label={t`看哪一组账户`}
              value={scope}
              options={textOptions(BOOK_SCOPES.filter(([id]) => scopes.includes(id)))}
              onValue={(value) => ctx.dispatch({ type: 'set', key: 'scope', value })}
            />
          )}
          <span className="kc-bo-equity">
            {t`合计权益`}
            <b>{total.value === null ? '—' : formatMoneyAmount(total.value.toFixed(), currency)}</b>
            <i>{currency}</i>
            <small>
              {counted === accounts.length
                ? t`${plural(counted, { other: '# 个账户' })}`
                : t`${plural(accounts.length, { other: '# 个账户' })}，算进 ${counted} 个`}
            </small>
          </span>
          <span className="kc-bo-by">
            <Button size="sm" onClick={save} disabled={accounts.length === 0}>{t`导出 CSV`}</Button>
          </span>
          {tail}
        </div>
        <BookNotes
          privacy={false}
          overview={{
            currency,
            accounts: accounts.map((row) => row.equity),
            apart: { equity: funds.apart, positions: [] },
            unpriced: 0,
            rates: funds.rates,
          }}
        />
      </header>
      <DataTable
        ctx={ctx}
        columns={fundsColumns}
        columnSpecs={fundsColumnSpecs}
        fixedLayout
        rows={rows}
        rowId={(row) => row.id}
        label={t`资金表`}
        exportName="funds-table"
        presorted
        rowTree={(row) => ({ level: row.level + 1, expanded: row.children > 0 ? row.expanded : undefined })}
        rowClass={(row) => `kc-fd-row is-${row.kind}`}
        onOpen={(row) => {
          if (row.kind !== 'total' && row.children > 0) setPicked(new Map([...picked, [row.id, !isOpen(row)]]))
        }}
      />
    </section>
  )
}
