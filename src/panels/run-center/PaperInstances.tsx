// SPDX-License-Identifier: AGPL-3.0-only
import { DataGrid, type GridColumn, type GridColumnLayout } from '@katana-ui/react/blocks'
import type { PositionRow } from '@katanaview/ledger'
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
import { formatPaperTodayPnl, paperOpenPositions } from './paper-instances-model'
import { instanceCommandHint, pnlTone } from './run-center-model'

type Row = NonNullable<TradingState['paperInstances']>[number]

export function PaperInstances({ empty = null }: { empty?: ReactNode }) {
  const { t } = useLingui()
  const { execution, ledger } = usePanelHost()
  const rows = useSelector(execution.store, (s) => s.paperInstances)
  useSelector(ledger.store, (s) => s.version)
  const [id, select] = useState<string | null>(null)
  const [focused, show] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const cancel = useRef<HTMLButtonElement>(null)
  if (!rows?.length) return empty
  const layout: GridColumnLayout[] = [
    { id: 'name', label: t`策略`, width: 148, visible: true },
    { id: 'symbol', label: t`品种周期`, width: 128, visible: true },
    { id: 'state', label: t`状态`, width: 76, visible: true },
    { id: 'today', label: t`今日盈亏`, width: 88, visible: true },
    { id: 'actions', label: t`操作`, width: 64, visible: true, align: 'end' },
    { id: 'last', label: t`最后一次动作`, width: 200, visible: true },
  ]
  const symbolFrame = (row: Row) =>
    `${parseSymbolRef(row.instrument).code} · ${translateText(frameLabel(row.interval))}`
  function text(part: string, row: Row) {
    switch (part) {
      case 'name':
        return `${row.name} · ${ledger.accountById(row.account)?.name ?? row.account}`
      case 'symbol':
        return symbolFrame(row)
      case 'state':
        if (row.state === 'retrying') return t`行情断了，重试中`
        return row.state === 'running' ? t`运行中` : t`已停止`
      case 'today':
        return formatPaperTodayPnl(row.today)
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
      const tip = part === 'today' && row.today !== null ? row.today : label
      return (
        <span className={part === 'today' ? `kc-run-pnl${tone ? ` is-${tone}` : ''}` : undefined} title={tip}>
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
  const stopping = id ? (rows.find((row) => row.id === id) ?? null) : null
  const stoppingLabel = stopping ? `${stopping.name} · ${symbolFrame(stopping)}` : (id ?? '')
  const stoppingHeld = stopping
    ? paperOpenPositions(ledger.queryAll({ kind: 'positions' }) as PositionRow[], stopping.account, stopping.instrument)
    : []
  const heldSummary = stoppingHeld.map((pos) => `${pos.side === 'long' ? t`多` : t`空`} ${pos.qty}`).join(' / ')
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
          meta={stopping ? symbolFrame(stopping) : undefined}
          description={t`对实例 ${stoppingLabel} 发出${name}`}
          initialFocus={cancel}
          width={440}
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
            <p>{instanceCommandHint('stop', stoppingLabel)}</p>
            {stoppingHeld.length > 0 ? (
              <p className="kc-run-warn">
                {t`当前仍有持仓（${heldSummary}），停止不会自动平仓，仓位还会继续盈亏；如需平仓请到持仓面板处理。`}
              </p>
            ) : (
              <p className="kc-run-reason-hint">{t`停止不会自动平仓；若之后有残留持仓，请到持仓面板处理。`}</p>
            )}
            {error && <p role="alert">{error}</p>}
          </div>
        </ConsoleDialog>
      )}
    </section>
  )
}
