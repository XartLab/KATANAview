// SPDX-License-Identifier: AGPL-3.0-only
import type { PriceLine, PriceLineDragEvent, PriceLineInput, PriceLineOptions } from '@katanaview/chart'
import { describe, expect, it } from 'vite-plus/test'
import type { PriceAlert } from '../kit/alerts'
import { ALERT_LINE, syncAlertLines, type AlertLine } from './alert-lines'

/** 记下建了、改了、摘了哪些线的假图表；drag 模拟用户拖线。 */
function fakeChart() {
  const created: PriceLineInput[] = []
  const removed: string[] = []
  const listeners = new Map<string, (event: PriceLineDragEvent) => void>()
  const chart = {
    createPriceLine(input: PriceLineInput): PriceLine {
      created.push(input)
      let options = { ...input } as PriceLineOptions
      return {
        options: () => options,
        applyOptions: (patch) => {
          options = { ...options, ...patch }
        },
        subscribeDrag: (listener) => {
          listeners.set(String(input.id), listener)
          return () => listeners.delete(String(input.id))
        },
        remove: () => removed.push(String(input.id)),
      }
    },
  }
  return {
    chart,
    created,
    removed,
    drag: (id: string, event: PriceLineDragEvent) => listeners.get(id)?.(event),
    listening: () => [...listeners.keys()],
  }
}

const alert = (id: string, patch: Partial<PriceAlert> = {}): PriceAlert => ({
  id,
  symbol: 'X@sim',
  condition: 'above',
  price: 100,
  repeat: 'once',
  expiresAt: null,
  note: '',
  status: 'active',
  createdAt: 0,
  armedAt: 0,
  triggeredAt: null,
  ...patch,
})

describe('图上的告警线', () => {
  it('每条告警一条能拖的虚线，价格轴上写「告警 ↑ / ↓」；拖着松手才交出新价', () => {
    const { chart, created, drag } = fakeChart()
    const lines = new Map<string, AlertLine>()
    const moved: [string, number][] = []
    syncAlertLines(lines, [alert('a'), alert('b', { condition: 'below', price: 90 })], chart, '#ffc03a', (id, price) =>
      moved.push([id, price]),
    )
    expect(created).toEqual([
      { price: 100, color: '#ffc03a', lineStyle: 'dashed', title: '告警 ↑', id: `${ALERT_LINE}a`, draggable: true },
      { price: 90, color: '#ffc03a', lineStyle: 'dashed', title: '告警 ↓', id: `${ALERT_LINE}b`, draggable: true },
    ])
    drag(`${ALERT_LINE}a`, { phase: 'move', price: 104 })
    drag(`${ALERT_LINE}a`, { phase: 'cancel', price: 100 })
    drag(`${ALERT_LINE}a`, { phase: 'end', price: 105 })
    expect(moved).toEqual([['a', 105]])
  })

  it('告警变了：价格、条件改的改线，没了的摘掉并退订，新的加上', () => {
    const { chart, created, removed, listening } = fakeChart()
    const lines = new Map<string, AlertLine>()
    syncAlertLines(lines, [alert('a'), alert('b')], chart, '#fff', () => {})
    syncAlertLines(lines, [alert('a', { price: 120, condition: 'below' }), alert('c')], chart, '#fff', () => {})
    expect(lines.get('a')!.line.options()).toMatchObject({ price: 120, title: '告警 ↓' })
    expect(removed).toEqual([`${ALERT_LINE}b`])
    expect(listening()).toEqual([`${ALERT_LINE}a`, `${ALERT_LINE}c`])
    expect(created).toHaveLength(3)
  })
})
