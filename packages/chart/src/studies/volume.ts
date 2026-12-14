// SPDX-License-Identifier: AGPL-3.0-only
import { AMBER, BLUE, fade, int, line, n, out, safe, ta, upDown } from './study-kit'
import type { Plot, Series, StudyDef } from './types'

// 成交量副图：柱按这一根收 ≥ 开用涨色、否则跌色（跟着图表的涨跌色走，红涨绿跌时也对），压 0.55 透明。
// 两条均线（TSP 对齐表 I04 的成交量均线）：第一条默认 20（原有），第二条默认关；A 股习惯的 MA5 / MA10 把两条设成 5、10，
// 口径同 tick-stock-panel（MIT，shy3130/tick-stock-panel@51f0929）pipeline.py 的 vol_ma5 / vol_ma10（volume.rolling_mean，含当根），
// 金样例见 fixtures/tsp-volume-price.json。

const BAR_ALPHA = 0.55

const average = (volume: number[], length: number, bars: number) => safe(() => ta.sma(volume, length), bars)

export const VOLUME: StudyDef = {
  id: 'volume',
  title: 'Volume',
  short: 'Vol',
  overlay: false,
  precision: null,
  inputs: [int('ma', 'MA length (0 = off)', 20, 0, 500), int('ma2', 'MA 2 length (0 = off)', 0, 0, 500)],
  compute: (bars, inputs, env) => {
    const { up, down } = upDown(env)
    const volume: Series = bars.map((bar) => bar.volume)
    const raw = bars.map((bar) => bar.volume)
    const plots: Plot[] = [
      {
        key: 'volume',
        title: 'Volume',
        kind: 'histogram',
        values: volume,
        color: up,
        colors: bars.map((bar) => fade(bar.close >= bar.open ? up : down, BAR_ALPHA)),
      },
    ]
    if (n(inputs, 'ma') > 0) plots.push(line('ma', 'Volume MA', average(raw, n(inputs, 'ma'), bars.length), AMBER))
    if (n(inputs, 'ma2') > 0) plots.push(line('ma2', 'Volume MA 2', average(raw, n(inputs, 'ma2'), bars.length), BLUE))
    return out(plots)
  },
}
