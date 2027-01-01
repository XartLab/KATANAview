// SPDX-License-Identifier: AGPL-3.0-only
import { i18n } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import type { Ledger } from '@katanaview/ledger'
import { useCallback, useState } from 'react'
import { useDisplayZone } from '../../time/use-display-zone'
import { Button } from '../../ui/Button'
import { ConsoleDialog } from '../../ui/ConsoleDialog'
import { ListTable, type ListColumn } from '../kit/table/ListTable'
import type { PanelDialogProps } from '../kit/types'
import { OrderTraceDialog } from '../ledger-tables/OrderTraceDialog'
import { useInstrumentPlaces, useLedgerRead } from '../ledger-tables/use-ledger'
import { checkRange, checkRows, checkVerdict, latestCheck, type CheckRow } from './fill-check'

const accountOf = (params: unknown): string => {
  const { account } = (params ?? {}) as { account?: unknown }
  return typeof account === 'string' ? account : ''
}

/** 核对出来的差异：一处一行，台账和交易所各是多少、差多少，点「委托」看原委托，关掉回到这里。 */
export function FillCheckDialog({ ctx, open, onClose, params }: PanelDialogProps) {
  useDisplayZone()
  const { t } = useLingui()
  const [order, setOrder] = useState<string | null>(null)
  const account = accountOf(params)
  const places = useInstrumentPlaces()
  const read = useCallback(
    (ledger: Ledger) => {
      const run = latestCheck(ledger, account)
      return run && { run, rows: checkRows(run, ledger, places) }
    },
    [account, places],
  )
  const check = useLedgerRead(read)
  const refused = (check?.rows ?? []).filter((row) => row.reason)
  return (
    <ConsoleDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
      title={t`成交核对`}
      description={t({ message: '台账和交易所对不上的成交与手续费', context: 'tooltip' })}
      width={820}
      className="kc-lt-dialog"
      footer={
        <>
          <span className="k-spacer" />
          <Button onClick={onClose}>{t`关闭`}</Button>
        </>
      }
    >
      {check && (
        <div className="kc-fill-check">
          <p>
            {checkRange(check.run)} · {checkVerdict(check.run)}
          </p>
          {check.rows.length > 0 && (
            <ListTable
              label={t`成交差异`}
              rows={check.rows}
              rowId={(row) => row.id}
              columns={columns(setOrder)}
              maxHeight={420}
            />
          )}
          {refused.map((row) => (
            <p key={row.id}>{t`${row.symbol} ${row.theirs} 没能记进台账：${row.reason}`}</p>
          ))}
        </div>
      )}
      {order && <OrderTraceDialog ctx={ctx} open onClose={() => setOrder(null)} params={{ orderId: order }} />}
    </ConsoleDialog>
  )
}

function columns(open: (orderId: string) => void): ListColumn<CheckRow>[] {
  return [
    { id: 'time', label: i18n._(msg`成交时间`), width: 150, type: 'time', value: (row) => row.time },
    { id: 'symbol', label: i18n._(msg`品种`), width: 100, text: (row) => row.symbol },
    { id: 'what', label: i18n._(msg`哪一项`), width: 72, text: (row) => row.what },
    { id: 'ours', label: i18n._(msg`台账`), width: 110, align: 'end', text: (row) => row.ours },
    { id: 'theirs', label: i18n._(msg`交易所`), width: 160, align: 'end', text: (row) => row.theirs },
    { id: 'gap', label: i18n._(msg`差多少`), width: 130, align: 'end', text: (row) => row.gap },
    {
      id: 'order',
      label: i18n._(msg`委托`),
      width: 72,
      align: 'end',
      text: (row) => (row.orderId ? i18n._(msg`查看`) : '—'),
      render: (row) => {
        const { orderId } = row
        if (!orderId) return '—'
        return (
          <Button
            variant="link"
            className="kc-dt-link"
            aria-label={i18n._(msg`查看 ${row.symbol} 的原委托`)}
            onClick={() => open(orderId)}
          >
            {i18n._(msg`查看`)}
          </Button>
        )
      },
    },
  ]
}
