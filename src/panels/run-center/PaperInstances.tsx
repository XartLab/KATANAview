// SPDX-License-Identifier: AGPL-3.0-only
import { DataGrid, type GridColumn, type GridColumnLayout } from '@katana-ui/react/blocks'
import { parseSymbolRef } from '@katanaview/market/catalog'
import { frameLabel } from '@katanaview/market/frames'
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { useRef, useState, type ReactNode } from 'react'
import type { TradingState } from '../../execution/client'
import { Button } from '../../ui/Button'
import { ConsoleDialog } from '../../ui/ConsoleDialog'
import { translateText } from '../../i18n/translate-message'
import { usePanelHost } from '../kit/host'
import { InstanceTrack } from './InstanceTrack'
import { instanceCommandHint, pnlTone } from './run-center-model'

type Row = NonNullable<TradingState['paperInstances']>[number]

export function PaperInstances({ empty = null }: { empty?: ReactNode }) {
  const { t } = useLingui()
  const { execution, ledger } = usePanelHost()
  const rows = useSelector(execution.store, (s) => s.paperInstances)
  const [id, select] = useState<string | null>(null)
  const [focused, show] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const cancel = useRef<HTMLButtonElement>(null)
  if (!rows?.length) return empty
  const layout: GridColumnLayout[] = [
    { id: 'name', label: t`策略`, width: 150, visible: true },
    { id: 'symbol', label: t`品种周期`, width: 140, visible: true },
    { id: 'state', label: t`状态`, width: 64, visible: true },
    { id: 'today', label: t`今日盈亏`, width: 80, visible: true },
    { id: 'actions', label: t`操作`, width: 74, visible: true, align: 'end' },
    { id: 'last', label: t`最后一次动作`, width: 200, visible: true },
  ]
  function text(part: string, row: Row) {
    switch (part) {
      case 'name':
        return `${row.name} · ${ledger.accountById(row.account)?.name ?? row.account}`
      case 'symbol':
        return `${parseSymbolRef(row.instrument).code} · ${translateText(frameLabel(row.interval))}`
      case 'state':
        if (row.state === 'retrying') return t`行情断了，重试中`
        return row.state === 'running' ? t`运行中` : t`已停止`
      case 'today':
        return row.today == null ? '—' : Number(row.today).toLocaleString(undefined, { maximumFractionDigits: 8 })
      case 'last':
        return row.missed ? t`${row.lastAction} · 错过 ${row.missed} 笔` : row.lastAction
      default:
        return ''
    }
  }
  const columns: GridColumn<Row>[] = layout.map(({ id: part }) => ({
    id: part,
    type: 'custom',
    text: (row) => text(part, row),
    cell: (row) => {
      if (part === 'actions')
        return row.state !== 'stopped' ? (
          <Button
            size="sm"
            variant="link"
            onClick={() => {
              setError('')
              select(row.id)
            }}
          >{t`停止`}</Button>
        ) : null
      const label = text(part, row)
      if (part === 'name')
        return (
          <Button size="sm" variant="link" title={label} onClick={() => show(row.id)}>
            {label}
          </Button>
        )
      const tone = part === 'today' ? pnlTone(row.today) : null
      return (
        <span className={part === 'today' ? `kc-run-pnl${tone ? ` is-${tone}` : ''}` : undefined} title={label}>
          {label}
        </span>
      )
    },
  }))
  const stop = async () => {
    if (!id || busy) return
    setBusy(true)
    try {
      const result = await execution.stopPaperStrategy(id)
      if (!result.ok) return setError(result.message)
      select(null)
    } catch (reason) {
      setError(String(reason))
    } finally {
      setBusy(false)
    }
  }
  const name = t`停止`
  const focus = rows.find((row) => row.id === focused) ?? rows.find((row) => row.state !== 'stopped') ?? rows[0]!
  return (
    <section className="kc-run-body" aria-label={t`模拟户策略`}>
      <h4 className="kc-run-title">{t`模拟户策略`}</h4>
      {focus.started !== undefined && focus.track && <InstanceTrack key={focus.id} row={focus} />}
      <div className="kc-ins is-wide">
        <DataGrid
          columns={columns}
          layout={layout}
          rows={rows}
          rowId={(row) => row.id}
          label={t`模拟户策略`}
          density="relaxed"
          rowProps={(row) => ({
            'data-instance': row.id,
            'aria-selected': row.id === focus.id,
            onClick: () => show(row.id),
          })}
        />
      </div>
      {id && (
        <ConsoleDialog
          open
          onOpenChange={(next) => {
            if (!next) select(null)
          }}
          title={t`${name}实例`}
          description={t`对实例 ${id} 发出${name}`}
          initialFocus={cancel}
          width={420}
          footer={
            <>
              <Button ref={cancel} onClick={() => select(null)}>{t`取消`}</Button>
              <Button variant="danger" disabled={busy} onClick={() => void stop()}>
                {name}
              </Button>
            </>
          }
        >
          <div className="kc-run-confirm">
            <p>{instanceCommandHint('stop', id)}</p>
            {error && <p role="alert">{error}</p>}
          </div>
        </ConsoleDialog>
      )}
    </section>
  )
}
