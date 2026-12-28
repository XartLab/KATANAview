// SPDX-License-Identifier: AGPL-3.0-only
import type { PriceLine, PriceLineDragEvent, PriceLineInput, PriceLineOptions } from '@katanaview/chart'
import { describe, expect, it, beforeAll } from 'vite-plus/test'
import type { PriceAlert } from '@katanaview/alerts'
import { ALERT_LINE, alertOfLine, syncAlertLines, type AlertLine } from './alert-lines'
import { activateLocale } from '../../../i18n/i18n'

beforeAll(() => activateLocale('zh-CN'))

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
        glideTo: (price) => {
          options = { ...options, price }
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
  symbol: 'X.SIM',
  condition: 'above',
  price: 100,
  upper: null,
  window: null,
  repeat: 'once',
  expiresAt: null,
  note: '',
  status: 'active',
  createdAt: 0,
  armedAt: 0,
  triggeredAt: null,
  ...patch,
})

const COLORS = { active: '#ffc03a', inactive: '#888888' }

describe('图上的提醒线', () => {
  it('每条提醒一条能拖的虚线，价格轴上写「提醒 ↑ / ↓」；拖着松手才交出新价', () => {
    const { chart, created, drag } = fakeChart()
    const lines = new Map<string, AlertLine>()
    const moved: [string, number][] = []
    syncAlertLines(lines, [alert('a'), alert('b', { condition: 'below', price: 90 })], chart, COLORS, (id, price) =>
      moved.push([id, price]),
    )
    expect(created).toEqual([
      { price: 100, color: '#ffc03a', lineStyle: 'dashed', title: '提醒 ↑', id: `${ALERT_LINE}a`, draggable: true },
      { price: 90, color: '#ffc03a', lineStyle: 'dashed', title: '提醒 ↓', id: `${ALERT_LINE}b`, draggable: true },
    ])
    drag(`${ALERT_LINE}a`, { phase: 'move', price: 104 })
    drag(`${ALERT_LINE}a`, { phase: 'cancel', price: 100 })
    drag(`${ALERT_LINE}a`, { phase: 'end', price: 105 })
    expect(moved).toEqual([['a', 105]])
  })

  it('看指标、画线的提醒没有固定价位，不画线', () => {
    const { chart, created } = fakeChart()
    syncAlertLines(new Map(), [alert('a', { price: 70, watch: {} as PriceAlert['watch'] })], chart, COLORS, () => {})
    expect(created).toEqual([])
  })

  it('持仓提醒（#3078）的止盈止损线写明是哪条、不能拖：一个批次的参数在仓位的「设持仓提醒…」里一起改；到期提醒不画线', () => {
    const { chart, created, drag } = fakeChart()
    const moved: string[] = []
    const lot = {
      account: 'acc',
      trade: 't',
      cost: 10,
      day: '2026-09-28',
      setting: { targetPct: 10, stopPct: 5, due: null, leadDays: 1 },
    }
    syncAlertLines(
      new Map(),
      [
        alert('tp', { condition: 'atLeast', price: 11, lot: { ...lot, role: 'target' } }),
        alert('sl', { condition: 'atMost', price: 9.5, lot: { ...lot, role: 'stop' } }),
        alert('due', { condition: 'date', price: Date.UTC(2026, 9, 13, 1, 15), lot: { ...lot, role: 'due' } }),
      ],
      chart,
      COLORS,
      (id) => moved.push(id),
    )
    expect(created.map(({ title, draggable }) => [title, draggable])).toEqual([
      ['止盈 ≥', false],
      ['止损 ≤', false],
    ])
    drag(`${ALERT_LINE}sl`, { phase: 'end', price: 9 })
    expect(moved).toEqual([])
  })

  it('提醒变了：价格、条件改的改线，没了的摘掉并退订，新的加上', () => {
    const { chart, created, removed, listening } = fakeChart()
    const lines = new Map<string, AlertLine>()
    syncAlertLines(lines, [alert('a'), alert('b')], chart, COLORS, () => {})
    syncAlertLines(lines, [alert('a', { price: 120, condition: 'below' }), alert('c')], chart, COLORS, () => {})
    expect(lines.get('a')!.line.options()).toMatchObject({ price: 120, title: '提醒 ↓' })
    expect(removed).toEqual([`${ALERT_LINE}b`])
    expect(listening()).toEqual([`${ALERT_LINE}a`, `${ALERT_LINE}c`])
    expect(created).toHaveLength(3)
  })

  it('通道上下沿各一条（拖上沿交出 upper）；上涨下跌没有线；不生效的淡色、不能拖，生效了换回来', () => {
    const { chart, created, drag } = fakeChart()
    const lines = new Map<string, AlertLine>()
    const moved: [string, number, string][] = []
    const channel = alert('c', { condition: 'inside', price: 90, upper: 110 })
    syncAlertLines(
      lines,
      [channel, alert('m', { condition: 'up', price: 5, window: 60_000 }), alert('s', { status: 'stopped' })],
      chart,
      COLORS,
      (id, price, edge) => moved.push([id, price, edge]),
    )
    expect(created.map(({ id, price, title, color, draggable }) => [id, price, title, color, draggable])).toEqual([
      [`${ALERT_LINE}c`, 90, '提醒 通道下沿', '#ffc03a', true],
      [`${ALERT_LINE}c:upper`, 110, '提醒 通道上沿', '#ffc03a', true],
      [`${ALERT_LINE}s`, 100, '提醒 ↑', '#888888', false],
    ])
    drag(`${ALERT_LINE}c:upper`, { phase: 'end', price: 115 })
    expect(moved).toEqual([['c', 115, 'upper']])
    expect(alertOfLine(`${ALERT_LINE}c:upper`)).toBe('c')
    expect(alertOfLine('order:1')).toBeNull()
    syncAlertLines(lines, [alert('s')], chart, COLORS, () => {})
    expect(lines.get('s')!.line.options()).toMatchObject({ color: '#ffc03a', draggable: true })
    expect([...lines.keys()]).toEqual(['s'])
  })
})
