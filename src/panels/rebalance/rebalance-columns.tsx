import type { DataColumn } from '../kit/DataTable'
import type { ColumnSpec, FieldSpec } from '../kit/types'
import { DASH, formatNumber } from '../ledger-tables/ledger-view'
import { DoubleBar } from './DoubleBar'
import { TargetInput } from './TargetInput'
import { TargetLock } from './TargetLock'
import {
  STATE_TAG,
  codeOf,
  driftText,
  pct,
  signedQty,
  tradeParts,
  tradeText,
  venueOf,
  type DeskRow,
  type DeskView,
} from './rebalance-rows'
import type { RebalanceRow } from './rebalance'

// 再平衡台的列（RebalanceDesk 卡）：代码·名称 · 双条 · Actual · In-flight · Projected · Target · New Delta · 漂移 · 交易清单。
// 五个数必须同时可见（product.md §3）：Actual、In-flight、Projected = Actual + In-flight、Target、New Delta = Target − Projected。
// 数量列一律是数量（持仓单位）；权重在双条和 Target 列里。漂移只有两档颜色：阈值内中性、超阈 amber，不做红绿。

export const rebalanceColumnSpecs: ColumnSpec[] = [
  { id: 'instrument', label: '代码 · 名称', width: 200, fixed: true },
  { id: 'bars', label: '当前 ▮ / 目标 ▯', width: 150 },
  { id: 'actual', label: 'Actual', width: 110, align: 'right' },
  { id: 'inflight', label: 'In-flight', width: 100, align: 'right' },
  { id: 'projected', label: 'Projected', width: 110, align: 'right' },
  { id: 'target', label: 'Target', width: 250, align: 'right' },
  { id: 'delta', label: 'New Delta', width: 140, align: 'right' },
  { id: 'drift', label: '漂移', width: 70, align: 'right' },
  { id: 'trade', label: '交易清单', width: 470 },
]

export const rebalanceFields: FieldSpec[] = [
  { key: 'sort', label: '排序', tab: 'view', type: 'text', default: '', maxLength: 40 },
  { key: 'target', label: '目标组合', tab: 'view', type: 'text', default: '', maxLength: 40 },
  {
    key: 'threshold',
    label: '漂移阈值',
    tab: 'view',
    type: 'number',
    default: 1.5,
    min: 0,
    max: 50,
    step: 0.5,
    unit: '%',
    tip: '|Projected 权重 − 目标权重| 不超过它的行不交易，折叠成「n 项阈值内」',
  },
]

const asset = (row: DeskRow): { row: RebalanceRow; view: DeskView } | null =>
  row.kind === 'asset' ? { row: row.row, view: row.view } : null

const qty = (row: DeskRow, pick: (r: RebalanceRow) => string | null, plus = false): string => {
  const own = asset(row)
  if (!own) return ''
  const value = pick(own.row)
  if (value === null) return DASH
  if (plus) return value === '0' ? '' : signedQty(value)
  return formatNumber(value)
}

const driftOver = (row: RebalanceRow): boolean => row.drift !== null && !row.within

export const rebalanceColumns: DataColumn<DeskRow>[] = [
  {
    id: 'instrument',
    text: (row) =>
      row.kind === 'fold'
        ? `${row.count} 项阈值内`
        : row.kind === 'cash'
          ? '现金'
          : [codeOf(row.row.instrument), venueOf(row.row.instrument)].filter(Boolean).join(' '),
    title: (row) =>
      row.kind === 'asset'
        ? row.row.instrument
        : row.kind === 'cash'
          ? '台账没有现金数据，当前现金算不出，不猜'
          : undefined,
    render: (row) => {
      if (row.kind === 'fold')
        return (
          <>
            <span className="kc-pb-caret" aria-hidden="true">
              {row.expanded ? '▾' : '▸'}
            </span>
            <span className="kc-dt-name">{row.count} 项阈值内</span>
            <span className="kc-pb-tag">不交易</span>
          </>
        )
      if (row.kind === 'cash') return <span className="kc-dt-name">现金</span>
      const state = row.row.state === 'ok' ? null : STATE_TAG[row.row.state]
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
            <span className="kc-pb-tag" title="持有但没设目标：不动它">
              未设目标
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
      if (own) return `当前 ${pct(own.row.actualWeight)} 目标 ${pct(own.row.targetWeight)}`
      return row.kind === 'cash' ? `目标 ${pct(row.target)}` : ''
    },
    title: (row) =>
      row.kind === 'asset' && row.row.projectedWeight !== null
        ? `当前 ${pct(row.row.actualWeight)}（实心）；在途之后 ${pct(row.row.projectedWeight)}（虚线段）；目标 ${pct(row.row.targetWeight)}（空心）`
        : undefined,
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
      return own && own.row.flightOrders > 0
        ? `${own.row.flightOrders} 张委托已被接受、还没成交。已有在途订单不重复生成交易`
        : undefined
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
    id: 'target',
    kind: 'number',
    text: (row) => {
      if (row.kind === 'cash') return row.target === null ? DASH : pct(row.target)
      const own = asset(row)
      if (!own) return ''
      const item = own.row.inTarget
      if (!item) return DASH
      return own.view.mode === 'weights'
        ? `${pct(own.row.targetWeight)}${own.row.target === null ? '' : ` ≈ ${formatNumber(own.row.target)}`}`
        : `${formatNumber(own.row.target ?? '0')}${own.row.targetWeight === null ? '' : ` ≈ ${pct(own.row.targetWeight)}`}`
    },
    title: (row) =>
      row.kind === 'cash'
        ? '目标现金 = 100% − 合计目标权重'
        : row.kind === 'asset'
          ? `Target：${row.view.mode === 'weights' ? '百分数，敲完回车提交' : '数量，敲完回车提交'}；写空去掉这一项`
          : undefined,
    render: (row) => {
      if (row.kind === 'cash') return <span>{row.target === null ? DASH : pct(row.target)}</span>
      if (row.kind !== 'asset') return null
      const { view } = row
      const weights = view.mode === 'weights'
      const value = row.row.targetItem
      const derived = weights
        ? row.row.target === null
          ? ''
          : `≈ ${formatNumber(row.row.target)}`
        : row.row.targetWeight === null
          ? ''
          : `≈ ${pct(row.row.targetWeight)}`
      return (
        <>
          {row.row.inTarget && derived && <span className="kc-rb-derived">{derived}</span>}
          {weights && row.row.inTarget && (
            <TargetLock
              locked={row.row.locked}
              label={`${codeOf(row.row.instrument)} 锁定目标`}
              onToggle={(locked) => view.lock(row.row.instrument, locked)}
            />
          )}
          <TargetInput
            value={value}
            unit={weights ? '%' : ''}
            label={`${codeOf(row.row.instrument)} 目标${weights ? '权重' : '数量'}`}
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
    title: (row) => (row.kind === 'asset' ? 'New Delta = Target − Projected（不是 Target − Actual）' : undefined),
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
        ? '漂移 = Projected 权重 − 目标权重，单位百分点（正为超配）'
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
        ? '@ 价是现价，只当参考价；价格类型留给篓子单。这里没有执行按钮'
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
