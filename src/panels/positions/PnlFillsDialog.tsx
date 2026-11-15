// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { i18n } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import { formatPrice, formatQty, type Ledger, type Trade } from '@katanaview/ledger'
import { useMemo } from 'react'
import { Button } from '../../ui/Button'
import { ConsoleDialog } from '../../ui/ConsoleDialog'
import { ListTable, type ListColumn } from '../kit/ListTable'
import type { PanelDialogProps } from '../kit/types'
import { feeSummary } from '../ledger-tables/order-trace-view'
import { SIDE_NAMES, instrumentCode } from '../ledger-tables/ledger-view'
import { useInstrumentPlaces, useLedgerRead } from '../ledger-tables/use-ledger'

// 盈亏由哪些成交构成（#1992，能力地图 3.4 的「从盈亏数字追到成交」）：仓位簿点浮盈 / 已平盈亏、或右键「盈亏由哪些成交构成…」打开。
// params 是 { sources: { accountId, instrument }[], label }。列的是这几个（账户、品种）下的全部普通成交：已平盈亏由其中配对平掉的部分算出，
// 浮盈由还持有的部分算出，两者用的是同一批成交，所以不拆开；每笔有委托号的行尾「追踪这笔单」，没有委托号的（补录的）不给。

type Source = { accountId: string; instrument: string }
export type PnlFillsParams = { sources: Source[]; label: string }

export function asPnlFillsParams(params: unknown): PnlFillsParams | null {
  if (typeof params !== 'object' || params === null) return null
  const { sources, label } = params as Record<string, unknown>
  if (!Array.isArray(sources) || typeof label !== 'string') return null
  const valid = sources.filter(
    (item): item is Source =>
      typeof item === 'object' &&
      item !== null &&
      typeof (item as Source).accountId === 'string' &&
      typeof (item as Source).instrument === 'string',
  )
  return { sources: valid, label }
}

const readFills = (ledger: Ledger): Trade[] => ledger.queryAll({ kind: 'trades' }) as Trade[]

export function PnlFillsDialog({ ctx, open, onClose, params }: PanelDialogProps) {
  const { t } = useLingui()
  const target = asPnlFillsParams(params)
  const all = useLedgerRead(readFills)
  const fills = useMemo(() => {
    if (!target) return []
    const keys = new Set(target.sources.map((source) => `${source.accountId}\u0000${source.instrument}`))
    return all
      .filter((trade) => trade.kind === 'fill' && keys.has(`${trade.accountId}\u0000${trade.instrument}`))
      .sort((a, b) => b.time - a.time || b.seq - a.seq)
  }, [all, target])
  const instrument = fills[0]?.instrument ?? target?.sources[0]?.instrument ?? ''
  const places = useInstrumentPlaces()(instrument)
  const columns: ListColumn<Trade>[] = [
    { id: 'time', label: i18n._(msg`时间`), width: 150, type: 'time', value: (f) => f.time },
    { id: 'side', label: i18n._(msg`方向`), width: 70, text: (f) => i18n._(SIDE_NAMES[f.side]) },
    {
      id: 'qty',
      label: i18n._(msg`数量`),
      width: 90,
      align: 'end',
      text: (f) => formatQty(f.qty, places.qty),
    },
    {
      id: 'price',
      label: i18n._(msg`价格`),
      width: 110,
      align: 'end',
      text: (f) => formatPrice(f.price, places.price),
    },
    { id: 'fee', label: i18n._(msg`手续费`), width: 110, align: 'end', text: (f) => feeSummary(f.fees) ?? '—' },
    {
      id: 'trace',
      label: '',
      width: 110,
      type: 'custom',
      text: () => '',
      cell: (f) =>
        f.orderId === null ? (
          <span title={t({ message: '补录的成交没有委托，没有链路可追', context: 'tooltip' })}>—</span>
        ) : (
          <button
            type="button"
            className="kc-dt-link"
            onClick={() => ctx.openPanelDialog('trace', { orderId: f.orderId })}
          >
            {t`追踪这笔单`}
          </button>
        ),
    },
  ]
  return (
    <ConsoleDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
      title={t`盈亏由哪些成交构成`}
      description={t({
        message: '这几个账户与品种下的全部成交：已平盈亏由其中配对平掉的算出，浮盈由还持有的算出。',
        context: 'tooltip',
      })}
      width={760}
      className="kc-lt-dialog"
      footer={
        <>
          <span className="k-spacer" />
          <Button onClick={onClose}>{t`关闭`}</Button>
        </>
      }
    >
      {target && (
        <div className="kc-ot">
          <p className="kc-ot-head" data-testid="pnl-fills-head">
            {target.label || instrumentCode(instrument)}
          </p>
          {fills.length === 0 ? (
            <p>{t`这里还没有成交。`}</p>
          ) : (
            <ListTable label={t`构成盈亏的成交`} rows={fills} rowId={(f) => f.id} columns={columns} />
          )}
        </div>
      )}
    </ConsoleDialog>
  )
}
