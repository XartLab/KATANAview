// SPDX-License-Identifier: AGPL-3.0-only
import type { PriceAlert } from '@katanaview/alerts'
import type { Drawing } from '@katanaview/chart'
import { describe, expect, it } from 'vite-plus/test'
import { symbolLevels } from './symbol-levels'
import type { PanelInstance } from './types'

const BTC = 'BTCUSDT-PERP.SIM'
const ETH = 'ETHUSDT-PERP.SIM'

const alert = (id: string, patch: Partial<PriceAlert> = {}): PriceAlert => ({
  id,
  symbol: BTC,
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

const line = (id: string, price: number, patch: Partial<Drawing> = {}): Drawing =>
  ({
    id,
    kind: 'horizontal-line',
    points: [{ time: 0, price }],
    style: { color: '#2962ff', width: 1, dash: 'solid' },
    ...patch,
  }) as Drawing

const chart = (id: string, drawings: Record<string, readonly Drawing[]>, kind: PanelInstance['kind'] = 'chart') =>
  ({
    id,
    kind,
    symbol: null,
    group: null,
    config: { settings: {}, columns: [], toolbar: { hidden: [], order: [] }, layers: [], template: null },
    drawings,
  }) as PanelInstance

describe('同品种的价位（市场深度的价格列）', () => {
  it('两张图各有水平线、生效与已触发的告警：只给同品种的水平线与生效的告警，价格从高到低', () => {
    const alerts = [
      alert('live', { price: 105 }),
      alert('fired', { price: 110, status: 'triggered', triggeredAt: 1 }),
      alert('other', { symbol: ETH, price: 120 }),
    ]
    const widgets = [
      chart('a', { [BTC]: [line('l1', 95, { text: '支撑' })] }),
      chart('b', { [ETH]: [line('l2', 3000)] }),
    ]
    expect(symbolLevels(BTC, alerts, widgets)).toEqual([
      { price: 105, kind: 'alert', text: null, color: null },
      { price: 95, kind: 'drawing', text: '支撑', color: '#2962ff' },
    ])
  })

  it('通道告警给下沿与上沿；移动类、停了的、过期的不给', () => {
    const alerts = [
      alert('channel', { condition: 'inside', price: 90, upper: 98 }),
      alert('move', { condition: 'upPct', price: 3, window: 60_000 }),
      alert('stopped', { price: 101, status: 'stopped' }),
      alert('expired', { price: 102, status: 'expired' }),
    ]
    expect(symbolLevels(BTC, alerts, []).map((level) => level.price)).toEqual([98, 90])
  })

  it('水平射线也算；隐藏的、别的画图、没有文字的写 null、不是图表的面板不读', () => {
    const widgets = [
      chart('a', {
        [BTC]: [
          line('ray', 99, { kind: 'horizontal-ray', text: '  ' } as Partial<Drawing>),
          line('hidden', 98, { hidden: true }),
          line('trend', 97, { kind: 'vertical-line' } as Partial<Drawing>),
        ],
      }),
      chart('dom', { [BTC]: [line('odd', 96)] }, 'dom'),
    ]
    expect(symbolLevels(BTC, [], widgets)).toEqual([{ price: 99, kind: 'drawing', text: null, color: '#2962ff' }])
  })

  it('画图同步写进几张图的同一条线（同一个 id）只算一次；不同 id 恰好同价的各算一条', () => {
    const synced = line('synced', 99, { text: '支撑' })
    const widgets = [
      chart('a', { [BTC]: [synced] }),
      chart('b', { [BTC]: [synced, line('twin', 99, { text: '压力' })] }),
    ]
    expect(symbolLevels(BTC, [], widgets)).toEqual([
      { price: 99, kind: 'drawing', text: '支撑', color: '#2962ff' },
      { price: 99, kind: 'drawing', text: '压力', color: '#2962ff' },
    ])
  })

  it('面板没有品种时什么都不给', () => {
    expect(symbolLevels(null, [alert('a')], [chart('a', { [BTC]: [line('l', 1)] })])).toEqual([])
  })
})
