// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { Download } from 'lucide-react'
import { useMemo } from 'react'
import type { ReplayReport, Playbook } from '@katanaview/ledger'
import { Button } from '../../ui/Button'
import { DataTable } from '../kit/table/DataTable'
import { downloadText } from '../kit/download'
import { usePanelHost } from '../kit/host'
import { PanelState } from '../kit/PanelState'
import { useInstrumentPlaces } from '../ledger-tables/use-ledger'
import type { PanelContext } from '../kit/types'
import { journalColumns, journalColumnSpecs, JOURNAL_SORT } from '../ledger-tables/journal-columns'
import { EstimateBadge } from '../kit/EstimateBadge'
import { tradesCsv } from './replay-trading-view'
import { useReplayZone } from './replay-zone'

// 交易列表（TradingView 的 List of trades，能导出）：这次回放交易平掉的每一笔，列和交易日志的日志页是同一套（journal-columns），
// 行就是交易日志里按这个账户筛出来的那批，所以这里和日志里一笔不差。备注、剧本在格子里直接改，经 ledgerAction。

export function TradesPage({ ctx, report }: { ctx: PanelContext; report: ReplayReport }) {
  const { t } = useLingui()
  const host = usePanelHost()
  const zone = useReplayZone(report.meta.instrument)
  const places = useInstrumentPlaces()
  const playbooks = host.ledger.queryAll({ kind: 'playbooks' }) as Playbook[]
  const columns = useMemo(
    () =>
      journalColumns({
        accountName: () => report.name,
        playbooks,
        act: (action) => host.ledgerAction(action, 'ui'),
        zone,
        places,
      }),
    // playbooks 每次读出新数组；台账变了报告也跟着换，这里只看报告
    // oxlint-disable-next-line react/exhaustive-deps
    [report, host, zone, places],
  )
  if (report.rows.length === 0)
    return (
      <PanelState title={t`还没有平仓的成交`}>
        <p>{t`开仓以后再平掉，就有一笔。开着的仓位在上面的概览里看浮动盈亏。`}</p>
      </PanelState>
    )
  return (
    <>
      <div className="kc-rt-toolbar">
        <Button
          size="sm"
          title={t({ message: '导出这次回放交易的交易列表为 CSV', context: 'tooltip' })}
          onClick={() => downloadText(tradesCsv(report.rows, columns, journalColumnSpecs), 'replay-trades.csv')}
        >
          <Download />
          {t`导出交易列表`}
        </Button>
        {report.meta.fidelity === 'bar' && <EstimateBadge />}
      </div>
      <DataTable
        ctx={ctx}
        columns={columns}
        columnSpecs={journalColumnSpecs}
        sortKey="sortTrades"
        rows={report.rows}
        rowId={(row) => row.key}
        label={t`交易列表`}
        exportName="replay-trades"
        defaultSort={JOURNAL_SORT}
        rowClass={(row) => (row.flags.includes('missingOpen') ? 'is-missing' : undefined)}
      />
    </>
  )
}
