// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { ChartModel } from '../model/chart-model'
import { HISTORY } from '../../e2e/fixtures/btcusdt-1m'
import { emptyOutput, type StudyDef, type StudyHud } from './types'

// HUD 读数卡（#589）：指标按根给卡，引擎不画，只经 studyReadout 交给宿主——跟图例同一根（最新一根或指针那根）。

// 录下的 BTCUSDT 1 分钟真实行情（e2e/fixtures/btcusdt-1m.ts）取前 30 根。
const bars = HISTORY.slice(0, 30)
const text = (value: number) => value.toFixed(2)
const change = (index: number) => bars[index].close - bars[index - 1].close
/** 第一根比上一根跌、涨的 K 线（断言两种颜色都走到）。 */
const firstDown = bars.findIndex((_, index) => index > 0 && change(index) < 0)
const firstUp = bars.findIndex((_, index) => index > 0 && change(index) > 0)

/** 测试用的 HUD 指标：每根一张右上角的卡，写收盘价与比上一根的涨跌（第一根没有上一根，没有卡）。 */
const hudStudy: StudyDef = {
  id: 'test-hud',
  title: 'HUD',
  short: 'HUD',
  overlay: true,
  precision: 0,
  inputs: [],
  compute(input) {
    const output = emptyOutput()
    output.hud = input.map((bar, index): StudyHud | null => {
      if (index === 0) return null
      const change = bar.close - input[index - 1].close
      return {
        anchor: 'top-right',
        title: '行情',
        tiles: [
          { label: '收', text: bar.close.toFixed(2) },
          { label: '涨跌', text: change.toFixed(2), color: change >= 0 ? 'up' : 'down' },
        ],
      }
    })
    return output
  },
}

const modelWith = (visible = true) => {
  const model = new ChartModel({})
  model.setData(bars)
  model.setStudies([{ id: 'h', type: 'test-hud', def: hudStudy, visible }])
  return model
}

describe('指标的 HUD 读数卡', () => {
  it('不给指针时读最新一根的卡', () => {
    const last = bars.length - 1
    const [readout] = modelWith().studyReadout(null)
    expect(readout.hud).toEqual({
      anchor: 'top-right',
      title: '行情',
      tiles: [
        { label: '收', text: text(bars[last].close) },
        { label: '涨跌', text: text(change(last)), color: change(last) >= 0 ? 'up' : 'down' },
      ],
    })
  })

  it('指针在旧 K 线上时读那一根的卡（涨跌色跟着那一根）；那一根没有卡是 null', () => {
    const model = modelWith()
    expect(firstDown).toBeGreaterThan(0)
    expect(firstUp).toBeGreaterThan(0)
    expect(model.studyReadout(firstDown)[0].hud?.tiles).toEqual([
      { label: '收', text: text(bars[firstDown].close) },
      { label: '涨跌', text: text(change(firstDown)), color: 'down' },
    ])
    expect(model.studyReadout(firstUp)[0].hud?.tiles[1]).toEqual({
      label: '涨跌',
      text: text(change(firstUp)),
      color: 'up',
    })
    expect(model.studyReadout(0)[0].hud).toBeNull()
  })

  it('没有 hud 输出的指标、隐藏着的指标读数里没有卡', () => {
    const model = new ChartModel({})
    model.setData(bars)
    model.setStudies([{ id: 'ma', type: 'sma', inputs: { length: 2 } }])
    expect(model.studyReadout(null)[0].hud).toBeNull()
    expect(modelWith(false).studyReadout(null)[0].hud).toBeNull()
  })
})
