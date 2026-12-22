// SPDX-License-Identifier: AGPL-3.0-only
import { useState } from 'react'
import { plural } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import { formatPrice, formatQty } from '@katanaview/ledger'
import { formatDateTime } from '../../time/format'
import { ListTable } from '../kit/table/ListTable'
import { Button } from '../../ui/Button'
import { ConsoleDialog } from '../../ui/ConsoleDialog'
import { usePanelHost } from '../kit/host'
import { FormMessage } from './FormMessage'
import { SIDE_NAMES, feeText, instrumentCode, readPending, type PendingBatch } from './ledger-view'
import { useInstrumentPlaces, useLedgerRead } from './use-ledger'
import { useDisplayZone } from '../../time/use-display-zone'

// 待确认批次：Agent 补录的成交先在这里，逐批接受或拒绝；接受后才进持仓与统计，拒绝就去掉（决策记录 0014，#236 决定 3）。
// Agent 不能自己接受（它调 batch.accept 会被拒），所以接受只能在这里点。面板里的「查看…」和顶栏「待确认」里的补录卡片都打开它。

/** 一批里最多列出几行，其余写「还有 N 笔」：批可以很大，对话框只让人看个大概再决定。 */
const SHOWN = 12

export function PendingDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useLingui()
  return (
    <ConsoleDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
      title={t`待确认的补录`}
      description={t({
        message: 'Agent 补录的成交先放在这里，逐批接受或拒绝；接受后才算进仓位与统计。',
        context: 'tooltip',
      })}
      width={640}
      className="kc-lt-dialog"
      footer={
        <>
          <span className="k-spacer" />
          <Button variant="primary" onClick={onClose}>
            {t`关闭`}
          </Button>
        </>
      }
    >
      <PendingList />
    </ConsoleDialog>
  )
}

function PendingList() {
  const { t } = useLingui()
  const pending = useLedgerRead(readPending)
  const [message, setMessage] = useState<{ text: string; bad: boolean } | null>(null)
  return (
    <div className="k-dlg-body kc-lt-form">
      {pending.length === 0 && <p className="kc-lt-hint">{t`没有待确认的批次。`}</p>}
      {pending.map((entry) => (
        <PendingBatchCard key={entry.batch.id} entry={entry} onMessage={setMessage} />
      ))}
      <FormMessage text={message?.text ?? null} bad={message?.bad} />
    </div>
  )
}

function PendingBatchCard({
  entry,
  onMessage,
}: {
  entry: PendingBatch
  onMessage: (message: { text: string; bad: boolean }) => void
}) {
  useDisplayZone()
  const { t, i18n } = useLingui()
  const host = usePanelHost()
  const places = useInstrumentPlaces()
  const { batch, trades, orders } = entry
  const decide = (type: 'batch.accept' | 'batch.reject') => {
    const result = host.ledgerAction({ type, batch: batch.id })
    onMessage({
      text: result.ok ? (result.message ?? (type === 'batch.accept' ? t`已接受` : t`已拒绝`)) : result.message,
      bad: !result.ok,
    })
  }
  return (
    <section className="kc-lt-section kc-lt-batch" aria-label={t`待确认批次：${entry.account}`}>
      <header>
        <h4>
          {orders.length
            ? t`Agent 补录 · ${entry.account} · ${plural(trades.length, { other: '# 笔成交' })}、${plural(orders.length, { other: '# 个订单' })}`
            : t`Agent 补录 · ${entry.account} · ${plural(trades.length, { other: '# 笔成交' })}`}
        </h4>
        <small>{formatDateTime(batch.time)}</small>
        <span className="k-spacer" />
        <Button size="sm" onClick={() => decide('batch.reject')}>
          {t`拒绝`}
        </Button>
        <Button size="sm" variant="primary" onClick={() => decide('batch.accept')}>
          {t`接受`}
        </Button>
      </header>
      <div className="kc-lt-sample">
        <ListTable
          label={t`待接受的成交`}
          rows={trades.slice(0, SHOWN)}
          rowId={(trade) => trade.id}
          columns={[
            {
              id: 'instrument',
              label: t`品种`,
              width: 120,
              text: (trade) => instrumentCode(trade.instrument),
              title: (trade) => trade.instrument,
            },
            {
              id: 'side',
              label: t`方向`,
              width: 70,
              type: 'side',
              value: (trade) => trade.side,
              format: { labels: { buy: i18n._(SIDE_NAMES.buy), sell: i18n._(SIDE_NAMES.sell) } },
            },
            {
              id: 'qty',
              label: t`数量`,
              width: 100,
              align: 'end',
              text: (trade) => formatQty(trade.qty, places(trade.instrument).qty),
            },
            {
              id: 'price',
              label: t`价格`,
              width: 110,
              align: 'end',
              text: (trade) => formatPrice(trade.price, places(trade.instrument).price),
            },
            { id: 'fees', label: t`手续费`, width: 100, align: 'end', text: (trade) => feeText(trade.fees) },
            { id: 'time', label: t`时间`, width: 150, type: 'time', value: (trade) => trade.time },
          ]}
        />
      </div>
      {trades.length > SHOWN && (
        <p className="kc-lt-hint">{t`还有 ${plural(trades.length - SHOWN, { other: '# 笔没列出' })}。`}</p>
      )}
    </section>
  )
}
