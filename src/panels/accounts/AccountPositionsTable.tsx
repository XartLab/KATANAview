// SPDX-License-Identifier: AGPL-3.0-only AND MIT
// 2026-12-27 改编自 KatanaUI 0.8.0 的 blocks/positions-table/positions-table.tsx。Copyright (c) 2026 Curry，许可见 design/account-board/LICENSE-katanaui。
// 不直接用 PositionsTable：它没有强平价时只能写「—」，没有价差和保证金率两项，也没处写「其他仓位价格不变时」和没有读数的原因。
// 类名与 data-slot 照旧，样式还用 KatanaUI 的 k-pos。
import { Stale } from '../ledger-tables/Stale'
import { useState } from 'react'
import { Button } from '@katana-ui/react'
import { PnlText } from '@katana-ui/react/quotes'
import {
  DataGrid,
  positionTotals,
  unrealizedPercent,
  type GridColumn,
  type GridColumnLayout,
  type PositionsTableLabels,
  type SortSpec,
} from '@katana-ui/react/blocks'
import { dec, formatSignedPercent } from '@katanaview/ledger'
import { t } from '@lingui/core/macro'
import { LiquidationDistance } from '../ledger-tables/LiquidationDistance'
import {
  distanceHint,
  distanceText,
  leverageText,
  liquidationHint,
  markHint,
  liquidationText,
  marginText,
  ratioHint,
  ratioText,
  riskTotals,
} from '../ledger-tables/position-risk'
import { useWidthOf } from '../kit/use-width-of'
import type { AccountPosition } from './account-data'

/** 品种、操作、距离三列加「更多列」那一格大约要 620px；比它窄就换成卡片。 */
const CARD_WIDTH = 620
const CARD_FIELDS = ['liquidation', 'distance', 'mark', 'entry', 'pnl', 'margin', 'ratio'] as const

export function AccountPositionsTable({
  positions,
  labels,
  onClose,
  onSetTpsl,
  protection,
  formatPrice: price,
  formatQuantity: quantity = (value) => String(Number(value.toFixed(8))),
  quantityTitle,
  formatAmount: amount,
  hideTotals,
}: {
  positions: readonly AccountPosition[]
  labels: PositionsTableLabels
  onClose?: (position: AccountPosition) => void
  onSetTpsl?: (position: AccountPosition) => void
  /** 每份仓位现在的保护（未设、仅止损、几档；short 是没护住整个仓位，用警示色），写在它自己的按钮上。 */
  protection: ReadonlyMap<string, { text: string; short: boolean }>
  formatPrice: (value: number, position: AccountPosition) => string
  formatQuantity?: (value: number, position: AccountPosition) => string
  quantityTitle?: (position: AccountPosition) => string | undefined
  formatAmount: (value: number) => string
  hideTotals: boolean
}) {
  const [sort, setSort] = useState<SortSpec | null>(null)
  const [root, setRoot] = useState<HTMLElement | null>(null)
  const width = useWidthOf(root)
  if (positions.length === 0)
    return (
      <div className="k-pos" data-slot="positions-table">
        <p className="k-pos-empty" role="status">
          {labels.empty}
        </p>
      </div>
    )
  const signed = (value: number) => `${value > 0 ? '+' : ''}${amount(value)}`
  const percentOf = (row: AccountPosition) => {
    const value = unrealizedPercent(row)
    return value === null || !Number.isFinite(value) ? null : formatSignedPercent(dec(String(value)))
  }
  // 放不下时按 priority 从大到小收起；有仓位快到强平价时，距离比浮盈先留下
  const near = positions.some((row) => row.risk.level !== 'none')
  const columns: GridColumn<AccountPosition>[] = [
    {
      id: 'symbol',
      priority: 1,
      type: 'custom',
      rowHeader: true,
      text: (row) => row.symbol,
      sort: (row) => row.symbol,
      cell: (row) => <span className="k-pos-symbol">{row.symbol}</span>,
    },
    {
      id: 'side',
      priority: 6,
      type: 'custom',
      text: (row) => labels.side[row.side],
      sort: (row) => row.side,
      cell: (row) => (
        <span className="k-pos-side" data-slot="position-side" data-side={row.side}>
          {labels.side[row.side]}
        </span>
      ),
    },
    {
      id: 'quantity',
      priority: 9,
      type: 'custom',
      text: (row) => quantity(row.quantity, row),
      sort: (row) => row.quantity,
      title: quantityTitle,
      cell: (row) => quantity(row.quantity, row),
    },
    {
      id: 'entry',
      priority: 11,
      type: 'custom',
      text: (row) => price(row.entryPrice, row),
      sort: (row) => row.entryPrice,
      cell: (row) => price(row.entryPrice, row),
    },
    {
      id: 'mark',
      priority: 8,
      type: 'custom',
      text: (row) => price(row.markPrice, row),
      sort: (row) => row.markPrice,
      title: (row) => markHint(row.risk),
      cell: (row) => <Stale at={row.stoppedAt ?? null}>{price(row.markPrice, row)}</Stale>,
    },
    {
      id: 'liquidation',
      priority: 5,
      type: 'custom',
      text: (row) => liquidationText(row.risk),
      sort: (row) => row.liquidationPrice ?? undefined,
      title: (row) => liquidationHint(row.risk),
      cell: (row) => (
        <Stale at={row.risk.stoppedAt}>
          <span data-slot="position-liquidation">{liquidationText(row.risk)}</span>
        </Stale>
      ),
    },
    {
      id: 'distance',
      priority: near ? 3 : 4,
      type: 'custom',
      text: (row) => distanceText(row.risk),
      // 越近越危险：升序排就是最危险的在前。
      sort: (row) => row.risk.percent ?? undefined,
      title: (row) => distanceHint(row.risk),
      cell: (row) => <LiquidationDistance risk={row.risk} />,
    },
    {
      id: 'pnl',
      priority: near ? 4 : 3,
      type: 'custom',
      text: (row) => [signed(row.unrealizedPnl), percentOf(row)].filter(Boolean).join(' '),
      sort: (row) => row.unrealizedPnl,
      cell: (row) => (
        <Stale at={row.stoppedAt ?? null}>
          <PnlText className="k-pos-pnl" value={row.unrealizedPnl}>
            {signed(row.unrealizedPnl)}
            {percentOf(row) && <span className="k-pos-pct">{percentOf(row)}</span>}
          </PnlText>
        </Stale>
      ),
    },
    {
      id: 'margin',
      priority: 7,
      type: 'custom',
      text: (row) => [marginText(row.risk), leverageText(row.risk)].filter(Boolean).join(' '),
      sort: (row) => row.margin ?? undefined,
      title: (row) => liquidationHint(row.risk),
      cell: (row) => (
        <span className="k-pos-margin" data-slot="position-margin">
          {marginText(row.risk)}
          {leverageText(row.risk) && <span className="k-pos-lev">{leverageText(row.risk)}</span>}
        </span>
      ),
    },
    {
      id: 'ratio',
      priority: 10,
      type: 'custom',
      text: (row) => ratioText(row.risk),
      sort: (row) => (row.risk.ratio === null ? undefined : Number(row.risk.ratio)),
      title: (row) => ratioHint(row.risk),
      cell: (row) => <span data-slot="position-ratio">{ratioText(row.risk)}</span>,
    },
    {
      id: 'actions',
      priority: 2,
      type: 'custom',
      text: () => '',
      cell: (row) => (
        <span className="k-pos-actions" data-slot="position-actions">
          {onClose && (
            <Button size="sm" data-action="close" aria-label={labels.closeFor(row)} onClick={() => onClose(row)}>
              {labels.close}
            </Button>
          )}
          {onSetTpsl && (
            <Button
              size="sm"
              data-action="tpsl"
              data-short={protection.get(row.id)?.short || undefined}
              aria-label={[labels.tpslFor(row), protection.get(row.id)?.text].filter(Boolean).join(' · ')}
              onClick={() => onSetTpsl(row)}
            >
              {protection.get(row.id)?.text ?? labels.tpsl}
            </Button>
          )}
        </span>
      ),
    },
  ]
  const name = labels.columns
  const text = (id: string, row: AccountPosition) => columns.find((column) => column.id === id)!.cell!(row)
  const layout: GridColumnLayout[] = [
    { id: 'symbol', label: name.symbol, width: 112, visible: true },
    { id: 'side', label: name.side, width: 48, visible: true },
    { id: 'quantity', label: name.quantity, width: 80, visible: true, align: 'end' },
    { id: 'entry', label: name.entry, width: 88, visible: true, align: 'end' },
    { id: 'mark', label: name.mark, width: 88, visible: true, align: 'end' },
    { id: 'liquidation', label: name.liquidation, width: 96, visible: true, align: 'end' },
    { id: 'distance', label: name.distance, width: 172, visible: true, align: 'end' },
    { id: 'pnl', label: name.pnl, width: 148, visible: true, align: 'end' },
    { id: 'margin', label: name.margin, width: 148, visible: true, align: 'end' },
    { id: 'ratio', label: t`保证金率`, width: 80, visible: true, align: 'end' },
    {
      id: 'actions',
      label: name.actions,
      width: onClose && onSetTpsl ? 156 : 92,
      visible: Boolean(onClose || onSetTpsl),
    },
  ]
  const totals = positionTotals(positions, 0)
  // 有几份快到强平线：按服务给的等级数，已经到线的单独说，不用 KatanaUI 拿最新价另算的那个
  const atRisk = riskTotals(positions.map((row) => row.risk.level))
  // 窄栏放不下一行：一份仓位一张卡，强平价和距离不收进「更多列」里
  if (width !== null && width < CARD_WIDTH)
    return (
      <div
        className="k-pos kc-pos-cards"
        data-slot="positions-table"
        ref={setRoot}
        role="table"
        aria-label={labels.list}
      >
        {positions.map((row) => (
          <div key={row.id} role="row" data-row={row.id} data-risk={row.risk.level} className="kc-pos-card">
            <div role="cell" className="kc-pos-card-head">
              {text('symbol', row)} {text('side', row)}{' '}
              <span title={quantityTitle?.(row)}>{text('quantity', row)}</span>
              {text('actions', row)}
            </div>
            {CARD_FIELDS.map((id) => {
              const { title } = columns.find((column) => column.id === id)!
              return (
                <div key={id} role="cell" title={title?.(row)}>
                  <small>{id === 'ratio' ? t`保证金率` : name[id]}</small>
                  <span>{text(id, row)}</span>
                </div>
              )
            })}
          </div>
        ))}
      </div>
    )
  return (
    <div className="k-pos" data-slot="positions-table" ref={setRoot}>
      <DataGrid
        classNames={{ root: 'k-pos-grid' }}
        columns={columns}
        layout={layout}
        rows={positions}
        rowId={(row) => row.id}
        label={labels.list}
        sort={sort}
        onSortChange={setSort}
        rowProps={(row) => ({ 'data-position': row.id, 'data-risk': row.risk.level, 'data-side': row.side })}
        density="relaxed"
        selectable={false}
        stretch
        fit
        maxHeight={520}
        foot={
          hideTotals ? undefined : (
            <div className="k-pos-foot" data-slot="positions-totals">
              <span className="k-pos-foot-label">{labels.totals.label}</span>
              <span>{labels.totals.count(totals.count)}</span>
              <span>
                {labels.totals.pnl}{' '}
                <PnlText
                  value={totals.unrealizedPnl}
                  data-slot="positions-total-pnl"
                  className={positions.some((row) => row.stoppedAt != null) ? 'kc-stopped' : undefined}
                >
                  {signed(totals.unrealizedPnl)}
                </PnlText>
              </span>
              <span>
                {labels.totals.margin} <span data-slot="positions-total-margin">{amount(totals.margin)}</span>
              </span>
              {atRisk.reached > 0 && (
                <span className="kc-liq" data-risk="reached" data-slot="positions-reached">
                  {t`${atRisk.reached} 个已到强平线`}
                </span>
              )}
              {atRisk.near > 0 && (
                <span className="k-pos-foot-risk" data-slot="positions-at-risk">
                  {labels.totals.atRisk(atRisk.near)}
                </span>
              )}
            </div>
          )
        }
      />
    </div>
  )
}
