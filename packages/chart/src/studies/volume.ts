// SPDX-License-Identifier: AGPL-3.0-only
import { AMBER, BLUE, int, line, n, out, safe, ta, UP } from './study-kit'
import type { Plot, Series, StudyDef } from './types'

// 成交量均线两条（#2719，TSP 对齐表 I04）：A 股习惯看 MA5、MA10（TSP pipeline.py 的 vol_ma5、vol_ma10，读自 51f0929）。
// 第一条的默认 20 是原来就有的（跟 TradingView 内置 Volume 的 MA 20 一样），不改，免得已存的图变样；第二条默认关，A 股用户设成 5 / 10。
const volumeMa = (volume: number[], length: number): Series => safe(() => ta.sma(volume, length), volume.length)

export const VOLUME: StudyDef = {
  id: 'volume',
  title: 'Volume',
  short: 'Vol',
  overlay: false,
  precision: null,
  inputs: [int('ma', 'MA length (0 = off)', 20, 0, 500), int('ma2', 'Second MA length (0 = off)', 0, 0, 500)],
  compute: (bars, inputs) => {
    const volume = bars.map((bar) => bar.volume)
    const plots: Plot[] = [
      {
        key: 'volume',
        title: 'Volume',
        kind: 'histogram',
        values: volume,
        color: UP,
        colors: bars.map((bar) => (bar.close >= bar.open ? 'rgba(91,211,107,0.55)' : 'rgba(255,90,90,0.55)')),
      },
    ]
    if (n(inputs, 'ma') > 0) plots.push(line('ma', 'Volume MA', volumeMa(volume, n(inputs, 'ma')), AMBER))
    if (n(inputs, 'ma2') > 0) plots.push(line('ma2', 'Volume MA 2', volumeMa(volume, n(inputs, 'ma2')), BLUE))
    return out(plots)
  },
}
