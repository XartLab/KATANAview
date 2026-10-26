// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { ChartModel } from '../model/chart-model'
import type { Bar } from '../model/types'
import { emptyOutput, type StudyDef, type StudyHud } from './types'

// HUD 读数卡（#589）：指标按根给卡，引擎不画，只经 studyReadout 交给宿主——跟图例同一根（最新一根或指针那根）。

const closes = [10, 11, 12, 9, 14]
const bars: Bar[] = closes.map((close, index) => ({
  time: index * 60_000,
  open: close,
  high: close,
  low: close,
  close,
  volume: 100,
}))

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
          { label: '收', text: String(bar.close) },
          { label: '涨跌', text: String(change), color: change >= 0 ? 'up' : 'down' },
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
    const [readout] = modelWith().studyReadout(null)
    expect(readout.hud).toEqual({
      anchor: 'top-right',
      title: '行情',
      tiles: [
        { label: '收', text: '14' },
        { label: '涨跌', text: '5', color: 'up' },
      ],
    })
  })

  it('指针在旧 K 线上时读那一根的卡；那一根没有卡是 null', () => {
    const model = modelWith()
    expect(model.studyReadout(3)[0].hud?.tiles).toEqual([
      { label: '收', text: '9' },
      { label: '涨跌', text: '-3', color: 'down' },
    ])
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
