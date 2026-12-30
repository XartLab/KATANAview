// SPDX-License-Identifier: AGPL-3.0-only
import { msg, plural, t } from '@lingui/core/macro'
import { formatQty, signedQty } from '@katanaview/ledger'
import type { DataColumn } from '../kit/table/DataTable'
import type { ColumnSpec, FieldSpec } from '../kit/types'
import { DASH } from '../ledger-tables/ledger-view'
import { DoubleBar } from './DoubleBar'
import { TargetInput } from './TargetInput'
import { TargetLock } from './TargetLock'
import {
  stateTag,
  codeOf,
  driftText,
  pct,
  tradeParts,
  tradeText,
  venueOf,
  type DeskRow,
  type DeskView,
} from '../ledger-tables/rebalance-rows'
import type { RebalanceRow } from '../ledger-tables/rebalance'

// 再平衡台的列（RebalanceDesk 卡）：代码·名称 · 双条 · Actual · In-flight · Projected · Target · New Delta · 漂移 · 交易清单。
// 五个数必须同时可见（product.md §3）：Actual、In-flight、Projected = Actual + In-flight、Target、New Delta = Target − Projected。
// 数量列一律是数量（持仓单位）；权重在双条和 Target 列里。漂移只有两档颜色：阈值内中性、超阈 amber，不做红绿。

export const rebalanceColumnSpecs: ColumnSpec[] = [
  { id: 'instrument', label: msg`代码 · 名称`, width: 200, fixed: true },
  { id: 'bars', label: msg`当前 ▮ / 目标 ▯`, width: 150 },
  { id: 'actual', label: 'Actual', width: 110, align: 'right' },
  { id: 'inflight', label: 'In-flight', width: 100, align: 'right' },
  { id: 'projected', label: 'Projected', width: 110, align: 'right' },
  { id: 'targetQty', label: msg`目标数量`, width: 130, align: 'right' },
  { id: 'target', label: 'Target', width: 170, align: 'right' },
  { id: 'delta', label: 'New Delta', width: 140, align: 'right' },
  { id: 'drift', label: msg`漂移`, width: 70, align: 'right' },
  { id: 'trade', label: msg`交易清单`, width: 470 },
]

export const rebalanceFields: FieldSpec[] = [
  { key: 'sort', label: msg`排序`, tab: 'view', type: 'text', default: '', maxLength: 40 },
  { key: 'target', label: msg`目标组合`, tab: 'view', type: 'text', default: '', maxLength: 40 },
  {
    key: 'threshold',
    label: msg`漂移阈值`,
    tab: 'view',
    type: 'number',
    default: 1.5,
    min: 0,
    max: 50,
    step: 0.5,
    unit: '%',
    tip: msg({
      message: '|Projected 权重 − 目标权重| 不超过它的行不交易，折叠成「n 项阈值内」',
      context: 'tooltip',
    }),
  },
]

const asset = (row: DeskRow): { row: RebalanceRow; view: DeskView } | null =>
  row.kind === 'asset' ? { row: row.row, view: row.view } : null

const qty = (row: DeskRow, pick: (r: RebalanceRow) => string | null, plus = false): string => {
  const own = asset(row)
  if (!own) return ''
  const value = pick(own.row)
  if (value === null) return DASH
  if (plus) return value === '0' ? '' : signedQty(value, own.row.qtyPlaces)
  return formatQty(value, own.row.qtyPlaces)
}

const driftOver = (row: RebalanceRow): boolean => row.drift !== null && !row.within

export const rebalanceColumns: DataColumn<DeskRow>[] = [
  {
    id: 'instrument',
    text: (row) =>
      row.kind === 'fold'
        ? t`${plural(row.count, { other: '# 项阈值内' })}`
        : row.kind === 'cash'
          ? t`现金`
          : [codeOf(row.row.instrument), venueOf(row.row.instrument)].filter(Boolean).join(' '),
    title: (row) =>
      row.kind === 'asset'
        ? row.row.instrument
        : row.kind === 'cash'
          ? t({ message: '台账没有现金数据，当前现金算不出，不猜', context: 'tooltip' })
          : undefined,
    render: (row) => {
      if (row.kind === 'fold')
        return (
          <>
            <span className="kc-pb-caret" aria-hidden="true">
              {row.expanded ? '▾' : '▸'}
            </span>
            <span className="kc-dt-name">{t`${plural(row.count, { other: '# 项阈值内' })}`}</span>
            <span className="kc-pb-tag">{t`不交易`}</span>
          </>
        )
      if (row.kind === 'cash') return <span className="kc-dt-name">{t`现金`}</span>
      const state = row.row.state === 'ok' ? null : stateTag(row.row.state)
      return (
        <>
          {row.level === 2 && <span className="kc-pb-indent" aria-hidden="true" />}
          <span className="kc-dt-name">{codeOf(row.row.instrument)}</span>
          <span className="kc-dt-tag">{venueOf(row.row.instrument)}</span>
          {state && (
            <span className="kc-pb-tag is-est" title={state.hint}>
              {state.text}
            </span>
          )}
          {!row.row.inTarget && row.row.state === 'ok' && Number(row.row.actual) > 0 && (
            <span className="kc-pb-tag" title={t({ message: '持有但没设目标：不动它', context: 'tooltip' })}>
              {t`未设目标`}
            </span>
          )}
        </>
      )
    },
  },
  {
    id: 'bars',
    text: (row) => {
      const own = asset(row)
      if (own) {
        const actual = pct(own.row.actualWeight)
        const target = pct(own.row.targetWeight)
        return t`当前 ${actual} 目标 ${target}`
      }
      if (row.kind === 'cash') {
        const target = pct(row.target)
        return t`目标 ${target}`
      }
      return ''
    },
    title: (row) => {
      if (row.kind !== 'asset' || row.row.projectedWeight === null) return undefined
      const actual = pct(row.row.actualWeight)
      const projected = pct(row.row.projectedWeight)
      const target = pct(row.row.targetWeight)
      return t({
        message: `当前 ${actual}（实心）；在途之后 ${projected}（虚线段）；目标 ${target}（空心）`,
        context: 'tooltip',
      })
    },
    render: (row) =>
      row.kind === 'asset' ? (
        <DoubleBar
          actual={row.row.actualWeight}
          projected={row.row.projectedWeight}
          target={row.row.targetWeight}
          scale={row.view.scale}
          drag={
            row.view.mode === 'weights' && row.row.inTarget
              ? { locked: row.row.locked, onCommit: (percent) => row.view.reweight(row.row.instrument, percent) }
              : undefined
          }
        />
      ) : row.kind === 'cash' ? (
        <DoubleBar actual={null} projected={null} target={row.target} scale={row.view.scale} />
      ) : null,
  },
  { id: 'actual', kind: 'number', text: (row) => qty(row, (r) => r.actual), sort: (row) => asset(row)?.row.actual },
  {
    id: 'inflight',
    kind: 'number',
    text: (row) => qty(row, (r) => r.inflight, true),
    title: (row) => {
      const own = asset(row)
      if (!own || own.row.flightOrders <= 0) return undefined
      return t({
        message: `${plural(own.row.flightOrders, { other: '# 张订单已被接受、还没成交。已有在途订单不重复生成交易' })}`,
        context: 'tooltip',
      })
    },
    render: (row) => {
      const text = qty(row, (r) => r.inflight, true)
      return text ? <span className="kc-pb-flight">{text}</span> : null
    },
  },
  {
    id: 'projected',
    kind: 'number',
    text: (row) => qty(row, (r) => r.projected),
    title: (row) => (row.kind === 'asset' ? 'Projected = Actual + In-flight' : undefined),
  },
  {
    id: 'targetQty',
    kind: 'number',
    text: (row) => {
      const own = asset(row)
      if (!own || !own.row.inTarget) return ''
      return own.row.target === null ? DASH : formatQty(own.row.target, own.row.qtyPlaces)
    },
    title: (row) =>
      row.kind === 'asset' && row.row.inTarget
        ? row.view.mode === 'weights'
          ? t({ message: '目标数量 = 目标权重 × 基数 ÷ 现价（不按整手取整；取整在交易清单里）', context: 'tooltip' })
          : t({ message: '目标数量：你填的数量', context: 'tooltip' })
        : undefined,
    sort: (row) => (asset(row)?.row.target == null ? undefined : Number(asset(row)!.row.target)),
  },
  {
    id: 'target',
    kind: 'number',
    text: (row) => {
      if (row.kind === 'cash') return row.target === null ? DASH : pct(row.target)
      const own = asset(row)
      if (!own) return ''
      if (!own.row.inTarget) return DASH
      return own.view.mode === 'weights'
        ? pct(own.row.targetWeight)
        : `${formatQty(own.row.targetItem ?? '0', own.row.qtyPlaces)}${own.row.targetWeight === null ? '' : ` ≈ ${pct(own.row.targetWeight)}`}`
    },
    title: (row) => {
      if (row.kind === 'cash') return t({ message: '目标现金 = 100% − 合计目标权重', context: 'tooltip' })
      if (row.kind !== 'asset') return undefined
      return row.view.mode === 'weights'
        ? t({
            message: 'Target：百分数，敲完回车提交；锁住后拖别的行时它不动；写空去掉这一项',
            context: 'tooltip',
          })
        : t({ message: 'Target：数量，敲完回车提交；写空去掉这一项', context: 'tooltip' })
    },
    render: (row) => {
      if (row.kind === 'cash') return <span>{row.target === null ? DASH : pct(row.target)}</span>
      if (row.kind !== 'asset') return null
      const { view } = row
      const code = codeOf(row.row.instrument)
      const weights = view.mode === 'weights'
      // 数量模式下目标权重是算出来的：写在输入框左边（权重模式下目标数量有自己的一列）
      const derived = !weights && row.row.targetWeight !== null ? `≈ ${pct(row.row.targetWeight)}` : ''
      return (
        <>
          {row.row.inTarget && derived && <span className="kc-rb-derived">{derived}</span>}
          {weights && row.row.inTarget && (
            <TargetLock
              locked={row.row.locked}
              label={t`${code} 锁定目标`}
              onToggle={(locked) => view.lock(row.row.instrument, locked)}
            />
          )}
          <TargetInput
            value={row.row.targetItem}
            unit={weights ? '%' : ''}
            label={weights ? t`${code} 目标权重` : t`${code} 目标数量`}
            onCommit={(raw) => view.commit(row.row.instrument, raw)}
          />
        </>
      )
    },
  },
  {
    id: 'delta',
    kind: 'number',
    text: (row) => qty(row, (r) => r.delta, true),
    sort: (row) => asset(row)?.row.delta ?? undefined,
    title: (row) =>
      row.kind === 'asset'
        ? t({ message: 'New Delta = Target − Projected（不是 Target − Actual）', context: 'tooltip' })
        : undefined,
  },
  {
    id: 'drift',
    kind: 'number',
    text: (row) => {
      const own = asset(row)
      return own ? driftText(own.row.drift) : ''
    },
    sort: (row) => (asset(row)?.row.drift == null ? undefined : Math.abs(asset(row)!.row.drift!)),
    title: (row) =>
      row.kind === 'asset' && row.row.drift !== null
        ? t({ message: '漂移 = Projected 权重 − 目标权重，单位百分点（正为超配）', context: 'tooltip' })
        : undefined,
    render: (row) => {
      const own = asset(row)
      if (!own) return null
      return <span className={driftOver(own.row) ? 'kc-rb-over' : undefined}>{driftText(own.row.drift)}</span>
    },
  },
  {
    id: 'trade',
    text: (row) => (row.kind === 'asset' ? tradeText(row.row, row.view.accounts > 1) : ''),
    sort: (row) => (asset(row)?.row.trade ? Number(asset(row)!.row.trade!.value) : undefined),
    title: (row) =>
      row.kind === 'asset' && row.row.trade
        ? t({ message: '@ 价是现价，只当参考价；价格类型留给篓子单。这里没有执行按钮', context: 'tooltip' })
        : undefined,
    render: (row) => {
      if (row.kind !== 'asset') return null
      const parts = tradeParts(row.row, row.view.accounts > 1)
      return parts.map((part, index) => (
        <span
          key={index}
          className={part.warn ? 'kc-rb-warn' : index === 0 && row.row.trade ? 'kc-rb-trade' : 'kc-rb-note'}
        >
          {index > 0 && ' · '}
          {part.text}
        </span>
      ))
    },
  },
]
