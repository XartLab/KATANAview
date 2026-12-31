// SPDX-License-Identifier: AGPL-3.0-only
// 把工作台的表投影到目录规定的属性。所有输入留在本 surface，由清理函数退订。
import type { ReactCatalogComponent } from '@a2ui/react/v0_9'
import { DataContext } from '@a2ui/web_core/resolution'
import type { SurfaceModel } from '@a2ui/web_core/v0_9'
import { isCall, isRecord, type CallValue } from './binding'
import type { AnalysisComponent } from './definition'
import { isStaleValue, isUnavailable } from './format'
import { kitView } from './kit-views'
import { rowsOf, type Row } from './tables'

const cellText = (value: unknown) => (typeof value === 'string' || typeof value === 'number' ? String(value) : '')

function companies(item: AnalysisComponent, rows: Row[], symbol: unknown) {
  const metrics = Array.isArray(item.metrics) ? item.metrics.filter(isRecord) : []
  if (isCall(item.rows) && item.rows.args?.dataset === 'cn.snapshot') {
    const ranked = [...rows].sort((a, b) => Number(b.amount ?? -1) - Number(a.amount ?? -1))
    const subject = ranked.find((row) => row.symbol === symbol)
    rows = ranked.slice(0, 200)
    if (subject && !rows.includes(subject)) rows[rows.length - 1] = subject
  }
  const hasSubject = rows.some((row) => row.subject === true)
  return rows.map((row) => {
    const code = cellText(row.symbol ?? row.code ?? row.id ?? '')
    const source = isRecord(row.values) ? row.values : row
    return {
      id: cellText(row.id ?? code),
      symbol: code,
      name: typeof row.name === 'string' ? row.name : undefined,
      subject: hasSubject ? row.subject === true : code === symbol,
      values: Object.fromEntries(
        metrics.map((metric) => {
          const id = cellText(metric.id)
          const value = source[id]
          // 平台百分比是小数。KatanaCompsTable 的 percent 在数值后直接加 %。
          const factor = isRecord(metric.format) && metric.format.style === 'percent' ? 100 : 1
          return [id, typeof value === 'number' && Number.isFinite(value) ? value * factor : null]
        }),
      ),
    }
  })
}

function statement(key: string, rows: Row[]) {
  if (key === 'values') {
    const byItem = new Map<string, Map<string, unknown>>()
    for (const row of rows) {
      const item = cellText(row.itemId ?? row.id ?? '')
      const period = cellText(row.periodId ?? row.period ?? '')
      if (!item || !period) return null
      const cells = byItem.get(item) ?? new Map<string, unknown>()
      if (cells.has(period)) return null
      cells.set(period, row.value ?? null)
      byItem.set(item, cells)
    }
    return Object.fromEntries([...byItem].map(([id, cells]) => [id, Object.fromEntries(cells)]))
  }
  const period = key === 'periods'
  const seen = new Map<string, { id: string; label: string }>()
  for (const row of rows) {
    const id = cellText((period ? (row.periodId ?? row.period) : row.itemId) ?? row.id ?? '')
    const label = cellText((period ? row.periodLabel : row.itemLabel) ?? row.label ?? id)
    if (id && !seen.has(id)) seen.set(id, { id, label })
  }
  return [...seen.values()]
}

export function kitValue(item: AnalysisComponent, key: string, result: unknown, symbol: unknown): unknown {
  if (isStaleValue(result)) return null
  if (isUnavailable(result) || result == null) return null
  const table = isRecord(result) && Array.isArray(result.rows)
  if (!table && (!Array.isArray(result) || !result.every(isRecord))) return result
  const rows = rowsOf(result)
  if (!rows || isUnavailable(rows)) return null
  if (item.component === 'KatanaCompsTable') return companies(item, rows, symbol)
  if (item.component === 'KatanaStatementTable') return statement(key, rows)
  if (item.component === 'KatanaNewsReader') {
    if (key === 'symbols') return rows.map((row) => row.symbol).filter(Boolean)
    return rows.flatMap((row) => {
      const value = row[key] ?? row.text
      return typeof value === 'string' ? value.split('\n').filter(Boolean) : []
    })
  }
  if (item.component === 'KatanaDataGrid') return rows.map((row, i) => ({ ...row, id: cellText(row.id ?? i) }))
  if (kitView(item.component)?.kind === 'value') return rows[0]?.[key] ?? null
  if (key === 'values' || key === 'xLabels')
    return rows.map((row) => row[key] ?? row[key === 'values' ? 'value' : 'label'])
  return rows
}

type Surface = SurfaceModel<ReactCatalogComponent>
type Output = { item: AnalysisComponent; prop: string; slot: string }

export function bindKitData(source: readonly AnalysisComponent[]) {
  const calls = new Map<string, { call: CallValue; outputs: Output[] }>()
  const slots: Record<string, unknown> = {}
  let nextSlot = 0
  const components = source.map((item) => {
    const view = kitView(item.component)
    if (!view) return item
    const wired = { ...item }
    for (const prop of [...view.data, ...view.optional]) {
      const call = item[prop]
      if (!isCall(call)) continue
      const key = JSON.stringify(call)
      const binding = calls.get(key) ?? { call, outputs: [] }
      const slot = 'v' + nextSlot++
      slots[slot] = null
      binding.outputs.push({ item, prop, slot })
      calls.set(key, binding)
      wired[prop] = { '@path': '/_kit/' + slot }
    }
    return wired
  })
  function connect(surface: Surface) {
    const context = new DataContext(surface, '/')
    const subs: { unsubscribe(): void }[] = []
    const dispose = () => {
      for (const sub of subs) sub.unsubscribe()
    }
    try {
      for (const { call, outputs } of calls.values()) {
        const apply = (result: unknown) => {
          const symbol = surface.dataModel.get('/symbol')
          for (const { item, prop, slot } of outputs) {
            surface.dataModel.set('/_kit/' + slot, kitValue(item, prop, result, symbol) ?? null, true)
          }
        }
        const sub = context.subscribeDynamicValue(call, apply)
        subs.push(sub)
        apply(sub.value)
        if (outputs.some((o) => o.item.component === 'KatanaCompsTable'))
          subs.push(surface.dataModel.subscribe('/symbol', () => apply(sub.value)))
      }
    } catch (error) {
      dispose()
      throw error
    }
    return dispose
  }
  return { components, slots, connect }
}
