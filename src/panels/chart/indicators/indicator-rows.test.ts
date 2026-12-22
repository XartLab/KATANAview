// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { StudyReadout } from '@katanaview/chart'
import type { Layer } from '../../kit/types'
import { compareRow, indicatorRow } from './indicator-rows'

const rsi: Layer = { id: 'l1', ref: 'rsi', hidden: false }
const readout: StudyReadout = {
  id: 'l1',
  pane: 'l1',
  values: [{ key: 'rsi', title: 'RSI', color: '#7e57c2', text: '61.20' }],
  missing: null,
  hud: null,
  note: null,
}
const origin = { kind: 'agent', agent: 'cli:claude-code', at: '2026-12-18T00:00:00.000Z' } as const

describe('指标图例的行模型', () => {
  it('名字、参数、值照状态栏设置；值关了只留名字', () => {
    const row = indicatorRow({}, rsi, readout, true)
    expect(row.title).toBe('RSI 14 收盘')
    expect(row.values).toEqual({ kind: 'values', values: readout.values, note: null })
    expect(row.showValues).toBe(true)
    expect(indicatorRow({ legendIndicatorArgs: false }, rsi, readout, true).title).toBe('RSI')
    expect(indicatorRow({ legendIndicatorValues: false }, rsi, readout, true).showValues).toBe(false)
  })

  it('只有 Agent 做的、还没核对的才带核对标记', () => {
    expect(indicatorRow({}, rsi, readout, true).agent).toBeNull()
    expect(indicatorRow({}, { ...rsi, origin, verified: false }, readout, true).agent).toEqual(origin)
    expect(indicatorRow({}, { ...rsi, origin, verified: true }, readout, true).agent).toBeNull()
  })

  it('比较品种：代码与交易所从品种串里拆，藏起来时不写值', () => {
    const layer: Layer = { id: 'c1', ref: 'compare', hidden: false, params: { symbol: 'SIM2USDT-PERP.SIM' } }
    const row = compareRow(layer, { close: 3674.371, precision: 2 }, undefined, '#ffb74d')
    expect(row.code).toBe('SIM2USDT.P')
    expect(row.value).toBe('3674.37')
    expect(compareRow({ ...layer, hidden: true }, { close: 1, precision: 2 }, undefined, undefined).value).toBeNull()
  })
})
