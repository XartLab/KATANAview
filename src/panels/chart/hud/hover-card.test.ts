// SPDX-License-Identifier: AGPL-3.0-only
import type { StudyReadout } from '@katanaview/chart'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale } from '../../../i18n/i18n'
import type { Layer } from '../../kit/types'
import { hoverCardModel, LINE_PIXELS, nearestLine, placeNear, type LinePoint } from './hover-card'

beforeAll(() => activateLocale('zh-CN'))

const points: LinePoint[] = [
  { layer: 'b1', key: 'upper', pane: 'main', y: 100 },
  { layer: 'b1', key: 'basis', pane: 'main', y: 140 },
  { layer: 'r1', key: 'rsi', pane: 'r1', y: 300 },
]

describe('悬停卡指着哪条线', () => {
  it('主图里只认 12px 以内的线，取最近的一条', () => {
    expect(nearestLine(points, 'main', 105)?.key).toBe('upper')
    expect(nearestLine(points, 'main', 135)?.key).toBe('basis')
    expect(nearestLine(points, 'main', 100 - LINE_PIXELS - 1)).toBeNull()
    expect(nearestLine(points, 'main', 120)).toBeNull()
  })

  it('指标自己的副图里不论远近都指着它的线；别的窗格的线不算', () => {
    expect(nearestLine(points, 'r1', 200)?.key).toBe('rsi')
    expect(nearestLine(points, 'other', 300)).toBeNull()
    expect(nearestLine(points, null, 100)).toBeNull()
  })
})

const layer: Layer = { id: 'b1', ref: 'bollinger', hidden: false } as Layer
const readout: StudyReadout = {
  id: 'b1',
  pane: 'main',
  missing: null,
  hud: null,
  note: null,
  values: [
    { key: 'upper', title: '上轨', color: '#3c86d8', text: '110.00' },
    { key: 'basis', title: '中轨', color: '#f08c2e', text: '100.00' },
    { key: 'lower', title: '下轨', color: '#3c86d8', text: '90.00' },
  ],
}

describe('悬停卡的内容', () => {
  it('写指标名与各条线的值，卡边取指着的那条线在这一根的颜色', () => {
    const model = hoverCardModel(layer, readout, true, 'basis')
    expect(model.title).toBe('BB 20 2 收盘 SMA')
    expect(model.rows.map((row) => [row.label, row.text, row.focus])).toEqual([
      ['上轨', '110.00', false],
      ['中轨', '100.00', true],
      ['下轨', '90.00', false],
    ])
    expect(model.accent).toBe('#f08c2e')
    expect(model.note).toBeNull()
  })

  it('没指着具体哪条（图例行的名字上）时卡边取第一条线的颜色', () => {
    expect(hoverCardModel(layer, readout, true, null).accent).toBe('#3c86d8')
  })

  it('没连接写「—」，隐藏了写「已隐藏」，都不写值', () => {
    expect(hoverCardModel(layer, readout, false, null)).toMatchObject({ note: '—', rows: [], accent: null })
    expect(hoverCardModel({ ...layer, hidden: true }, readout, true, null)).toMatchObject({ note: '已隐藏', rows: [] })
  })
})

describe('跟着光标摆框', () => {
  const bounds = { width: 400, height: 300 }
  const size = { width: 100, height: 80 }
  const gap = { x: 16, y: 20 }

  it('默认在光标右下', () => {
    expect(placeNear({ x: 50, y: 40 }, size, bounds, gap)).toEqual({ left: 66, top: 60 })
  })

  it('右边、下面放不下就翻到左边、上面', () => {
    expect(placeNear({ x: 350, y: 260 }, size, bounds, gap)).toEqual({ left: 234, top: 160 })
  })

  it('比图还大时贴着左上角，不伸出图外', () => {
    expect(placeNear({ x: 10, y: 10 }, { width: 500, height: 400 }, bounds, gap)).toEqual({ left: 0, top: 0 })
  })
})
