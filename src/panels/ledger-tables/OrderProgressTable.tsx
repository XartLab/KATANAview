// SPDX-License-Identifier: AGPL-3.0-only
import { useMemo, useState, type ComponentProps } from 'react'
import { t } from '@lingui/core/macro'
import { Button } from '../../ui/Button'
import { DataTable } from '../kit/table/DataTable'
import { parseSort, sortHeads } from '../kit/table/data-table-model'
import type { OrderTableRow } from './ledger-view'
import { attentionRank, buildOrderProgress } from './order-progress'
import { OrderProgressCell, progressLabel } from './OrderProgressCell'
import { readTraceData } from './order-trace-view'
import { useLedgerRead } from './use-ledger'

type Props = ComponentProps<typeof DataTable<OrderTableRow>>

/** 只收起当前筛选范围中的已成子单。挂单、拒单、异常和范围外的母单所对应的子单仍是独立可操作的行。 */
export function OrderProgressTable(props: Props) {
  const { rows, columns, ctx, sortKey = 'sort', defaultSort } = props
  const data = useLedgerRead(readTraceData)
  const nodes = useMemo(() => buildOrderProgress(data.orders, data.trades, data.intents, data.specs), [data])
  const [first, setFirst] = useState(true)
  const [notice, setNotice] = useState<string | null>(null)
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set())
  const visible =
    props.fixedLayout || !ctx.instance.config.columns?.some((column) => column.id === 'qty' && !column.visible)
  const { groups, nested } = useMemo(() => {
    const byId = new Map(rows.filter((row) => !row.intentId).map((row) => [row.id, row]))
    const groups = new Map<string, OrderTableRow[]>()
    const nested = new Set<string>()
    if (!visible) return { groups, nested }
    for (const row of byId.values()) {
      const node = nodes.get(row.id)
      if (!node?.children.length) continue
      const children = node.children.map((child) => byId.get(child.order.id))
      if (
        !children.every(
          (child): child is OrderTableRow =>
            !!child && child.state === 'filled' && !child.stalled && !child.unverified && !child.stale,
        )
      )
        continue
      groups.set(row.id, children)
      for (const child of children) nested.add(child.id)
    }
    return { groups, nested }
  }, [nodes, rows, visible])
  const toggle = (id: string) =>
    setOpen((previous) => {
      const next = new Set(previous)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  const display = (row: OrderTableRow) => {
    const node = !row.intentId && nodes.get(row.id)
    return node ? { node, places: row.places.qty, spec: data.specs.get(row.instrument) } : null
  }
  const values = useMemo(
    () =>
      rows.map((row) => {
        const node = !row.intentId && nodes.get(row.id)
        if (!node) return row
        const reason =
          row.state === 'rejected' || row.state === 'expired'
            ? node.order.events
                ?.slice()
                .reverse()
                .find((e) => e.kind === row.state)?.note
            : ''
        return node.scope === 'parent' || reason
          ? { ...row, avgPrice: node.scope === 'parent' ? node.avgPrice : row.avgPrice, comment: reason || row.comment }
          : row
      }),
    [nodes, rows],
  )
  // 收列不能丢掉委托价、来源和异常证据；用户显式隐藏的列仍按自己的布局处理。
  const specs = props.columnSpecs ?? ctx.spec.columns
  const required = new Set<string>()
  if (!props.fixedLayout) required.add('account')
  if (values.some((row) => row.price !== null || row.stopPrice !== null)) required.add('price')
  if (
    values.some(
      (row) => row.stalled || (row.comment && (row.owner.kind !== 'strategy' || row.owner.name !== row.comment)),
    )
  )
    required.add('comment')
  if (values.some((row) => row.owner.kind === 'strategy')) required.add('strategy')
  const enhanced = columns.map((column) =>
    column.id !== 'qty'
      ? column
      : {
          ...column,
          csv: column.csv ?? column.text,
          csvHeader: () => t`数量`,
          text: (row: OrderTableRow) => {
            const item = display(row)
            return item ? progressLabel(item).text : column.text(row)
          },
          render: (row: OrderTableRow) => {
            const item = display(row)
            if (!item) return column.text(row)
            const group = groups.get(row.id)
            return (
              <OrderProgressCell
                {...item}
                disclosure={
                  group ? { count: group.length, expanded: open.has(row.id), toggle: () => toggle(row.id) } : undefined
                }
                onTrace={() => ctx.openPanelDialog('trace', { orderId: row.id })}
              />
            )
          },
        },
  )
  const byTime = !props.fixedLayout && (ctx.settings[sortKey] || defaultSort) === 'time:desc'
  const rank = (row: OrderTableRow) => attentionRank(row, nodes.get(row.id))
  const problems = byTime ? values.filter((row) => rank(row) < 2).length : 0
  const tree = useMemo(() => {
    if (!groups.size && !(first && problems)) return null
    const ids = columns.map((column) => column.id)
    const sort = parseSort(ctx.settings[sortKey], ids) ?? parseSort(defaultSort, ids)
    const heads = sortHeads(
      values.filter((row) => !nested.has(row.id)),
      columns.find((column) => column.id === sort?.id),
      sort,
      () => 0,
    )
    if (first && problems) heads.sort((a, b) => attentionRank(a, nodes.get(a.id)) - attentionRank(b, nodes.get(b.id)))
    const shown: OrderTableRow[] = []
    const levels = new Map<string, number>()
    const stack = heads.reverse().map((row) => ({ row, level: 1 }))
    while (stack.length) {
      const { row, level } = stack.pop()!
      shown.push(row)
      levels.set(row.id, level)
      if (!open.has(row.id)) continue
      const children = groups.get(row.id) ?? []
      for (let i = children.length - 1; i >= 0; i--) stack.push({ row: children[i], level: level + 1 })
    }
    return { shown, levels }
  }, [columns, ctx.settings, defaultSort, groups, nested, open, values, sortKey, first, problems, nodes])
  function openRow(row: OrderTableRow) {
    setNotice(null)
    if (groups.has(row.id) && !props.onOpen) return toggle(row.id)
    if (ctx.instance.group == null || nodes.get(row.id)?.scope !== 'child') return props.onOpen?.(row)
    const symbol = row.instrument
    if (ctx.instance.symbol !== symbol) {
      const changed = ctx.dispatch({ type: 'symbol', symbol })
      if (!changed.ok) return setNotice(changed.message)
    }
    const result = ctx.dispatch({ type: 'showRange', symbol, from: row.time, to: row.time })
    if (!result.ok) setNotice(result.message)
  }
  return (
    <DataTable
      {...props}
      columnSpecs={specs?.map((spec) => (required.has(spec.id) ? { ...spec, keepVisible: true } : spec))}
      columns={enhanced}
      rows={tree?.shown ?? values}
      presorted={!!tree}
      rowTree={
        tree && groups.size
          ? (row) => ({
              level: tree.levels.get(row.id) ?? 1,
              expanded: groups.has(row.id) ? open.has(row.id) : undefined,
            })
          : undefined
      }
      onOpen={openRow}
      foot={
        notice || problems ? (
          <>
            {!!problems && (
              <Button size="sm" aria-pressed={first} onClick={() => setFirst(!first)}>
                {t`异常优先`} · {problems}
              </Button>
            )}
            {notice && <span role="status">{notice}</span>}
            {props.foot}
          </>
        ) : (
          props.foot
        )
      }
    />
  )
}
